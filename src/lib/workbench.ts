import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AppWindow,
  Bookmark,
  Camera,
  SquareTerminal,
  Activity,
  Clock3,
  Gauge,
  Wrench,
} from "lucide-react";
import { normalizeShortcuts } from "./apps";
import { AI_USAGE_ENABLED, SCHEDULED_JOBS_ENABLED } from "./featureFlags";
import { confirmDialog } from "./dialogs";

const ALL_TOOLS = [
  { id: "apps", name: "Applications", icon: AppWindow },
  { id: "bookmarks", name: "Bookmarks", icon: Bookmark },
  { id: "terminal", name: "Terminals", icon: SquareTerminal },
  { id: "jobs", name: "Scheduled jobs", icon: Clock3 },
  { id: "usage", name: "AI usage", icon: Gauge },
  { id: "monitor", name: "System monitor", icon: Activity },
  { id: "screenshot", name: "Screenshots", icon: Camera },
  { id: "tools", name: "Tools", icon: Wrench },
] as const;
export type Tool = (typeof ALL_TOOLS)[number]["id"];
export const tools: readonly (typeof ALL_TOOLS)[number][] = ALL_TOOLS.filter(
  (item) =>
    (item.id !== "jobs" || SCHEDULED_JOBS_ENABLED) && (item.id !== "usage" || AI_USAGE_ENABLED),
);
export type Shortcut = { id: string; name: string; path: string };
export type RootGroup = {
  id: string;
  name: string;
  collapsed?: boolean;
  parentId?: string;
};
export type ProfileGroup = RootGroup;
export type CommandAction = "run" | "type";
export type ExecutionMode = "sequential" | "continue";
export type StartProfileOptions = {
  isStartup?: boolean;
  skipConfirm?: boolean;
};
export type CommandStep = {
  id: string;
  action: CommandAction;
  command: string;
  delaySecs: number;
};
export type ShellOs = "windows" | "macos" | "linux";
export type PaneShells = Partial<Record<ShellOs, string>>;
export type ShellOption = { value: string; label: string };
export const SHELL_OS_LIST: readonly ShellOs[] = ["windows", "macos", "linux"];
export const SHELL_OS_LABELS: Record<ShellOs, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};
export const SHELL_OPTIONS_BY_OS: Record<ShellOs, readonly ShellOption[]> = {
  windows: [
    { value: "powershell", label: "PowerShell" },
    { value: "pwsh", label: "PowerShell 7 (pwsh)" },
    { value: "cmd", label: "Command Prompt (cmd)" },
  ],
  macos: [
    { value: "zsh", label: "Zsh" },
    { value: "bash", label: "Bash" },
  ],
  linux: [
    { value: "bash", label: "Bash" },
    { value: "zsh", label: "Zsh" },
  ],
};
export type Pane = {
  name: string;
  cwd: string;
  shell: string;
  shells?: PaneShells;
  command: string;
  icon?: string;
  color?: string;
  env?: string;
  steps?: CommandStep[];
  executionMode?: ExecutionMode;
};
export type SessionPane = Pane & {
  root?: string;
  resolvedEnv?: Record<string, string>;
  resolvedSteps?: CommandStep[];
};
export type Profile = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  pinned?: boolean;
  group?: string;
  split: boolean;
  defaultCwd?: string;
  env?: string;
  askBeforeRunOnStartup?: boolean;
  askBeforeRun?: boolean;
  panes: Pane[];
};
export type TerminalPanePayload = {
  cwd: string;
  root?: string;
  shell: string;
  command: string;
  env: Record<string, string>;
  steps: { action: CommandAction; command: string; delaySecs: number }[];
  executionMode: ExecutionMode;
};
export type Job = {
  id: string;
  name: string;
  pane: Pane;
  next: number;
  mode: "once" | "daily" | "interval";
  minutes: number;
  enabled: boolean;
  last?: string;
};
export type Session = Omit<Profile, "panes"> & {
  panes: SessionPane[];
  jobId?: string;
  ended?: boolean;
  root?: string;
  startedAt?: number;
  kind?: "shell" | "ai";
};
export function blankStep(command = "", action: CommandAction = "run", delaySecs = 0): CommandStep {
  return {
    id: crypto.randomUUID(),
    action,
    command,
    delaySecs,
  };
}
export function detectShellOs(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
): ShellOs {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Mac|iPod|iPhone|iPad/i.test(userAgent)) return "macos";
  return "linux";
}
export function defaultPlatformShell(target?: ShellOs | boolean): string {
  const os: ShellOs =
    typeof target === "boolean" ? (target ? "windows" : "linux") : (target ?? detectShellOs());
  if (os === "windows") return "powershell";
  if (os === "macos") return "zsh";
  return "bash";
}
export function projectRootPlaceholder(os: ShellOs = detectShellOs()): string {
  if (os === "windows") return "D:\\path\\to\\project";
  if (os === "macos") return "/Users/you/project";
  return "/home/you/project";
}
export function isShellSupportedOnOs(shell: string, os: ShellOs): boolean {
  return SHELL_OPTIONS_BY_OS[os].some((opt) => opt.value === shell);
}
export function cleanPaneShells(shells?: PaneShells): PaneShells | undefined {
  if (!shells || typeof shells !== "object") return undefined;
  const out: PaneShells = {};
  for (const os of SHELL_OS_LIST) {
    const raw = shells[os];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || trimmed === "default") continue;
    if (isShellSupportedOnOs(trimmed, os)) {
      out[os] = trimmed;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
export function paneShellsForEditor(pane: Pick<Pane, "shell" | "shells">): Record<ShellOs, string> {
  const cleaned = cleanPaneShells(pane.shells);
  const legacy = (pane.shell ?? "").trim().toLowerCase();
  const useLegacy = !cleaned && Boolean(legacy) && legacy !== "default";
  return {
    windows: cleaned?.windows ?? (useLegacy && isShellSupportedOnOs(legacy, "windows") ? legacy : ""),
    macos: cleaned?.macos ?? (useLegacy && isShellSupportedOnOs(legacy, "macos") ? legacy : ""),
    linux: cleaned?.linux ?? (useLegacy && isShellSupportedOnOs(legacy, "linux") ? legacy : ""),
  };
}
export function hasCustomPaneShell(pane: Pick<Pane, "shell" | "shells">): boolean {
  if (cleanPaneShells(pane.shells)) return true;
  const legacy = (pane.shell ?? "").trim().toLowerCase();
  return Boolean(legacy) && legacy !== "default";
}
export function resolvePaneShell(
  pane: Pick<Pane, "shell" | "shells">,
  os: ShellOs = detectShellOs(),
): string {
  if (pane.shells && typeof pane.shells === "object" && Object.prototype.hasOwnProperty.call(pane.shells, os)) {
    const osShell = (pane.shells[os] ?? "").trim().toLowerCase();
    if (!osShell || osShell === "default") return defaultPlatformShell(os);
    if (isShellSupportedOnOs(osShell, os)) return osShell;
    return defaultPlatformShell(os);
  }
  const legacy = (pane.shell ?? "").trim().toLowerCase();
  if (!legacy || legacy === "default") return defaultPlatformShell(os);
  if (isShellSupportedOnOs(legacy, os)) return legacy;
  return defaultPlatformShell(os);
}
export function resolveShell(shell?: string, target?: ShellOs | boolean): string {
  const trimmed = (shell ?? "").trim();
  if (!trimmed || trimmed === "default") return defaultPlatformShell(target);
  return trimmed;
}
export function blankPane(cwd = ""): Pane {
  return {
    cwd,
    name: "Shell",
    shell: defaultPlatformShell(),
    command: "",
  };
}
export const BLOCKED_ENV_KEYS = new Set([
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "SYSTEMROOT",
  "WINDIR",
  "PSMODULEPATH",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "LD_AUDIT",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "DYLD_FRAMEWORK_PATH",
  "NODE_OPTIONS",
  "PYTHONPATH",
  "PYTHONSTARTUP",
  "RUBYOPT",
  "PERL5OPT",
  "BASH_ENV",
  "ENV",
  "PROMPT_COMMAND",
  "IFS",
  "GIT_SSH_COMMAND",
  "GIT_EXEC_PATH",
  "SHELL",
  "ZDOTDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "TERM",
]);

export function findBlockedEnvKeys(env: Record<string, string>): string[] {
  return Object.keys(env).filter((k) => BLOCKED_ENV_KEYS.has(k.trim().toUpperCase()));
}

export function sanitizeTypeCommand(command: string): string {
  return command.replace(/[\r\n\0]+/g, "");
}

export function parseEnvText(text?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!text) return out;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = rawLine.indexOf("=");
    if (eq <= 0) continue;
    const key = rawLine.slice(0, eq).trim();
    if (!key || /\s/.test(key)) continue;
    const value = rawLine.slice(eq + 1).replace(/\r$/, "");
    out[key] = value;
  }
  return out;
}
export function mergeEnv(profileEnv?: string, paneEnv?: string): Record<string, string> {
  return {
    ...parseEnvText(profileEnv),
    ...parseEnvText(paneEnv),
  };
}
export function clampDelaySecs(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(3600, Math.round(n * 100) / 100);
}
export function getPaneSteps(pane: Pane): CommandStep[] {
  if (Array.isArray(pane.steps)) {
    return pane.steps
      .filter((step): step is CommandStep => Boolean(step && typeof step === "object"))
      .map((step, i) => ({
        id: typeof step.id === "string" && step.id ? step.id : `step-${i}`,
        action: step.action === "type" ? "type" : "run",
        command:
          typeof step.command === "string"
            ? step.action === "type"
              ? sanitizeTypeCommand(step.command)
              : step.command
            : "",
        delaySecs: clampDelaySecs(step.delaySecs),
      }));
  }
  return pane.command
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, i) => ({
      id: `legacy-${i}`,
      action: "run" as const,
      command: line,
      delaySecs: 0,
    }));
}
export function stepsToCommandText(steps: readonly CommandStep[]): string {
  return steps
    .filter((s) => s.action === "run" && s.command.trim().length > 0)
    .map((s) => s.command)
    .join("\n");
}
export function isLegacyAbsoluteCwd(path?: string): boolean {
  const trimmed = (path ?? "").trim();
  if (!trimmed || trimmed.includes("${workspaceFolder}")) return false;
  return isAbsolutePath(trimmed);
}
export function normalizeProfiles(raw: unknown): Profile[] {
  if (!Array.isArray(raw)) return [];
  const out: Profile[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const p = item as Partial<Profile>;
    if (typeof p.id !== "string" || !p.id || typeof p.name !== "string") continue;
    if (seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    const panes: Pane[] = Array.isArray(p.panes)
      ? p.panes
          .filter((x): x is Pane => Boolean(x && typeof x === "object"))
          .map((pane, idx) => {
            const shells = cleanPaneShells(pane.shells);
            return {
              name: typeof pane.name === "string" && pane.name ? pane.name : `Shell ${idx + 1}`,
              cwd: typeof pane.cwd === "string" ? pane.cwd : "",
              shell: typeof pane.shell === "string" ? pane.shell : "",
              ...(shells ? { shells } : {}),
              command: typeof pane.command === "string" ? pane.command : "",
              ...(typeof pane.icon === "string" ? { icon: pane.icon } : {}),
              ...(typeof pane.color === "string" ? { color: pane.color } : {}),
              ...(typeof pane.env === "string" ? { env: pane.env } : {}),
              ...(Array.isArray(pane.steps)
                ? {
                    steps: pane.steps
                      .filter((s): s is CommandStep => Boolean(s && typeof s === "object"))
                      .map((s, si) => ({
                        id: typeof s.id === "string" && s.id ? s.id : `step-${si}`,
                        action: s.action === "type" ? ("type" as const) : ("run" as const),
                        command:
                          typeof s.command === "string"
                            ? s.action === "type"
                              ? sanitizeTypeCommand(s.command)
                              : s.command
                            : "",
                        delaySecs: clampDelaySecs(s.delaySecs),
                      })),
                  }
                : {}),
              ...(pane.executionMode === "continue" || pane.executionMode === "sequential"
                ? { executionMode: pane.executionMode }
                : {}),
            };
          })
      : [];
    out.push({
      id: p.id,
      name: p.name,
      ...(typeof p.description === "string" ? { description: p.description } : {}),
      ...(typeof p.icon === "string" ? { icon: p.icon } : {}),
      ...(typeof p.color === "string" ? { color: p.color } : {}),
      ...(typeof p.pinned === "boolean" ? { pinned: p.pinned } : {}),
      ...(typeof p.group === "string" && p.group.trim() ? { group: p.group.trim() } : {}),
      split: Boolean(p.split),
      ...(typeof p.defaultCwd === "string" ? { defaultCwd: p.defaultCwd } : {}),
      ...(typeof p.env === "string" ? { env: p.env } : {}),
      ...(typeof p.askBeforeRunOnStartup === "boolean"
        ? { askBeforeRunOnStartup: p.askBeforeRunOnStartup }
        : {}),
      ...(typeof p.askBeforeRun === "boolean" ? { askBeforeRun: p.askBeforeRun } : {}),
      panes: panes.length > 0 ? panes : [{ ...blankPane(""), shell: "" }],
    });
  }
  return out;
}

export function sortProfilesPinnedFirst(profiles: readonly Profile[]): Profile[] {
  const pinned: Profile[] = [];
  const rest: Profile[] = [];
  for (const profile of profiles) {
    if (profile.pinned) pinned.push(profile);
    else rest.push(profile);
  }
  return [...pinned, ...rest];
}

export function toggleProfilePinned(profiles: readonly Profile[], id: string): Profile[] {
  return profiles.map((p) => (p.id === id ? { ...p, pinned: !p.pinned } : p));
}

export function profileGroupKey(rawName?: string): string {
  return (rawName ?? "").trim().toLowerCase();
}

export function hasProfileGroupName(
  groups: readonly ProfileGroup[],
  rawName: string,
  excludeId?: string,
): boolean {
  return hasRootGroupName(groups, rawName, excludeId);
}

export function mergeProfileGroups(
  stored: readonly ProfileGroup[],
  profiles: readonly Profile[],
): ProfileGroup[] {
  const seenKeys = new Set<string>();
  const out: ProfileGroup[] = [];
  for (const g of stored) {
    const key = profileGroupKey(g.name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    out.push(g);
  }
  for (const p of profiles) {
    const name = (p.group ?? "").trim();
    const key = profileGroupKey(name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    out.push({ id: `synced:${key}`, name });
  }
  return out;
}

export function resolveProfileGroup(
  groups: readonly ProfileGroup[],
  rawGroupName?: string,
): ProfileGroup | null {
  const key = profileGroupKey(rawGroupName);
  if (!key) return null;
  return groups.find((g) => profileGroupKey(g.name) === key) ?? null;
}

export function partitionProfilesByGroup(
  profiles: readonly Profile[],
  groups: readonly ProfileGroup[],
): {
  grouped: { group: ProfileGroup; profiles: Profile[] }[];
  ungrouped: Profile[];
} {
  const buckets = new Map<string, Profile[]>();
  const idByKey = new Map<string, string>();
  for (const g of groups) {
    buckets.set(g.id, []);
    const key = profileGroupKey(g.name);
    if (key && !idByKey.has(key)) idByKey.set(key, g.id);
  }
  const ungrouped: Profile[] = [];
  for (const profile of profiles) {
    const key = profileGroupKey(profile.group);
    const gid = key ? idByKey.get(key) : undefined;
    if (gid && buckets.has(gid)) {
      buckets.get(gid)!.push(profile);
    } else {
      ungrouped.push(profile);
    }
  }
  return {
    grouped: groups.map((group) => ({ group, profiles: buckets.get(group.id) ?? [] })),
    ungrouped,
  };
}

export function assignProfileGroup(
  profiles: readonly Profile[],
  profileId: string,
  rawGroupName: string | null,
): Profile[] {
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx === -1) return profiles as Profile[];
  const nextGroup = rawGroupName?.trim() || "";
  const currentGroup = (profiles[idx].group ?? "").trim();
  if (currentGroup === nextGroup) return profiles as Profile[];
  return profiles.map((p, i) => {
    if (i !== idx) return p;
    if (nextGroup) return { ...p, group: nextGroup };
    const { group: _, ...rest } = p;
    return rest;
  });
}

export function reorderProfilesList(
  profiles: readonly Profile[],
  fromId: string,
  toId: string,
  position: "before" | "after" = "before",
): Profile[] {
  if (!fromId || !toId || fromId === toId) return profiles as Profile[];
  const fromIdx = profiles.findIndex((p) => p.id === fromId);
  const toIdx = profiles.findIndex((p) => p.id === toId);
  if (fromIdx === -1 || toIdx === -1) return profiles as Profile[];
  const next = [...profiles];
  const [moved] = next.splice(fromIdx, 1);
  let targetIdx = next.findIndex((p) => p.id === toId);
  if (position === "after") targetIdx += 1;
  next.splice(targetIdx, 0, moved);
  const unchanged = next.every((p, i) => p === profiles[i]);
  return unchanged ? (profiles as Profile[]) : next;
}

export function moveProfileToGroupInList(
  profiles: readonly Profile[],
  fromId: string,
  rawGroupName: string | null,
  toId?: string,
  position: "before" | "after" = "before",
): Profile[] {
  const assigned = assignProfileGroup(profiles, fromId, rawGroupName);
  if (!toId || fromId === toId) return assigned;
  return reorderProfilesList(assigned, fromId, toId, position);
}

export function moveProfileInSection(
  profiles: readonly Profile[],
  profileId: string,
  delta: -1 | 1,
  groups?: readonly ProfileGroup[],
): Profile[] {
  const ordered = sortProfilesPinnedFirst(profiles);
  const target = ordered.find((p) => p.id === profileId);
  if (!target) return profiles as Profile[];
  const inPinned = Boolean(target.pinned);
  let section: Profile[];
  if (inPinned || !groups) {
    section = ordered.filter((p) => Boolean(p.pinned) === inPinned);
  } else {
    const groupId = resolveProfileGroup(groups, target.group)?.id ?? null;
    section = ordered.filter(
      (p) => !p.pinned && (resolveProfileGroup(groups, p.group)?.id ?? null) === groupId,
    );
  }
  const idx = section.findIndex((p) => p.id === profileId);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= section.length) return profiles as Profile[];
  const neighbor = section[targetIdx];
  return reorderProfilesList(ordered, profileId, neighbor.id, delta < 0 ? "before" : "after");
}

export function reorderProfileGroupsList(
  groups: readonly ProfileGroup[],
  fromId: string,
  toId: string,
  position: "before" | "after" = "before",
): ProfileGroup[] {
  if (!fromId || !toId || fromId === toId) return groups as ProfileGroup[];
  const fromIdx = groups.findIndex((g) => g.id === fromId);
  const toIdx = groups.findIndex((g) => g.id === toId);
  if (fromIdx === -1 || toIdx === -1) return groups as ProfileGroup[];
  const next = [...groups];
  const [moved] = next.splice(fromIdx, 1);
  let targetIdx = next.findIndex((g) => g.id === toId);
  if (position === "after") targetIdx += 1;
  next.splice(targetIdx, 0, moved);
  const unchanged = next.every((g, i) => g === groups[i]);
  return unchanged ? (groups as ProfileGroup[]) : next;
}

export function moveProfileGroupInList(
  groups: readonly ProfileGroup[],
  groupId: string,
  delta: -1 | 1,
): ProfileGroup[] {
  const idx = groups.findIndex((g) => g.id === groupId);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= groups.length) return groups as ProfileGroup[];
  const neighbor = groups[targetIdx];
  return reorderProfileGroupsList(groups, groupId, neighbor.id, delta < 0 ? "before" : "after");
}

export function resolveProfileDropSlot(
  rows: readonly { id: string; midY: number }[],
  draggingId: string,
  clientY: number,
): { id: string; position: "before" | "after" } | null {
  const draggingIdx = rows.findIndex((r) => r.id === draggingId);
  if (draggingIdx === -1 || rows.length < 2) return null;
  let insertIdx = rows.length;
  for (let i = 0; i < rows.length; i += 1) {
    if (clientY < rows[i].midY) {
      insertIdx = i;
      break;
    }
  }
  if (insertIdx === draggingIdx || insertIdx === draggingIdx + 1) return null;
  if (insertIdx < rows.length) {
    return { id: rows[insertIdx].id, position: "before" };
  }
  return { id: rows[rows.length - 1].id, position: "after" };
}

export function renameProfileGroupInState(
  storedGroups: readonly ProfileGroup[],
  effectiveGroups: readonly ProfileGroup[],
  profiles: readonly Profile[],
  id: string,
  rawName: string,
): { groups: ProfileGroup[]; profiles: Profile[] } {
  const nextName = rawName.trim();
  const existing = effectiveGroups.find((g) => g.id === id);
  if (!nextName || !existing) {
    return { groups: storedGroups as ProfileGroup[], profiles: profiles as Profile[] };
  }
  if (existing.name === nextName) {
    return { groups: storedGroups as ProfileGroup[], profiles: profiles as Profile[] };
  }
  if (hasProfileGroupName(effectiveGroups, nextName, id)) {
    return { groups: storedGroups as ProfileGroup[], profiles: profiles as Profile[] };
  }
  const oldKey = profileGroupKey(existing.name);
  const inStored = storedGroups.some((g) => g.id === id);
  const nextGroups = inStored
    ? storedGroups.map((g) => (g.id === id ? { ...g, name: nextName } : g))
    : [...storedGroups, { ...existing, name: nextName }];
  let changedProfiles = false;
  const nextProfiles = profiles.map((p) => {
    if (profileGroupKey(p.group) !== oldKey) return p;
    if (p.group === nextName) return p;
    changedProfiles = true;
    return { ...p, group: nextName };
  });
  return {
    groups: nextGroups,
    profiles: changedProfiles ? nextProfiles : (profiles as Profile[]),
  };
}

export function removeProfileGroupInState(
  storedGroups: readonly ProfileGroup[],
  effectiveGroups: readonly ProfileGroup[],
  profiles: readonly Profile[],
  id: string,
): { groups: ProfileGroup[]; profiles: Profile[] } {
  const existing = effectiveGroups.find((g) => g.id === id);
  const targetKey = existing ? profileGroupKey(existing.name) : "";
  const hasStored = storedGroups.some((g) => g.id === id);
  let changedProfiles = false;
  const nextProfiles = targetKey
    ? profiles.map((p) => {
        if (profileGroupKey(p.group) !== targetKey) return p;
        changedProfiles = true;
        const { group: _, ...rest } = p;
        return rest;
      })
    : (profiles as Profile[]);
  if (!hasStored && !changedProfiles) {
    return { groups: storedGroups as ProfileGroup[], profiles: profiles as Profile[] };
  }
  return {
    groups: hasStored ? storedGroups.filter((g) => g.id !== id) : (storedGroups as ProfileGroup[]),
    profiles: changedProfiles ? nextProfiles : (profiles as Profile[]),
  };
}

export function filterProfiles(profiles: readonly Profile[], query: string): Profile[] {
  const sorted = sortProfilesPinnedFirst(profiles);
  const q = query.trim().toLowerCase();
  if (!q) return sorted;
  return sorted.filter((profile) => {
    if (profile.name.toLowerCase().includes(q)) return true;
    if (profile.description?.toLowerCase().includes(q)) return true;
    if (profile.group?.toLowerCase().includes(q)) return true;
    if (profile.defaultCwd?.toLowerCase().includes(q)) return true;
    if (profile.icon?.toLowerCase().includes(q)) return true;
    return profile.panes.some((pane) => {
      if (pane.name.toLowerCase().includes(q)) return true;
      if (pane.cwd.toLowerCase().includes(q)) return true;
      if (pane.shell.toLowerCase().includes(q)) return true;
      if (pane.shells && Object.values(pane.shells).some((s) => s?.toLowerCase().includes(q))) {
        return true;
      }
      if (pane.command.toLowerCase().includes(q)) return true;
      return getPaneSteps(pane).some((step) => step.command.toLowerCase().includes(q));
    });
  });
}

function stripSurroundingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isWindowsPath(path: string): boolean {
  return /^[a-zA-Z]:/.test(path) || path.startsWith("\\\\");
}

export function isAbsolutePath(path: string): boolean {
  const cleaned = stripSurroundingQuotes(path);
  return (
    /^[a-zA-Z]:[\\/]/.test(cleaned) ||
    /^[a-zA-Z]:$/.test(cleaned) ||
    cleaned.startsWith("\\\\") ||
    cleaned.startsWith("/")
  );
}

export function normalizeRootPath(raw: string): string {
  const cleaned = stripSurroundingQuotes(raw);
  if (!cleaned) return "";
  if (/^[a-zA-Z]:[\\/]*$/.test(cleaned)) {
    return `${cleaned[0].toUpperCase()}:\\`;
  }
  if (/^\/+$/.test(cleaned)) return "/";
  return cleaned.replace(/[\\/]+$/, "");
}

export function rootKey(path: string): string {
  const norm = normalizeRootPath(path);
  if (!norm) return "";
  return isWindowsPath(norm) ? norm.replace(/\//g, "\\").toLowerCase() : norm;
}

export function uniquePaths(paths: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const norm = normalizeRootPath(raw);
    if (!norm) continue;
    const key = rootKey(norm);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(norm);
  }
  return result;
}

export function addProjectRoot(
  roots: readonly string[],
  rawPath: string,
): { roots: string[]; path: string | null } {
  const norm = normalizeRootPath(rawPath);
  if (!norm) return { roots: [...roots], path: null };
  const key = rootKey(norm);
  const existing = roots.find((r) => rootKey(r) === key);
  if (existing) return { roots: [...roots], path: existing };
  return { roots: [...roots, norm], path: norm };
}

export function addProjectRoots(
  roots: readonly string[],
  rawPaths: readonly string[],
): { roots: string[]; paths: string[]; added: string[] } {
  const next = [...roots];
  const existingByKey = new Map<string, string>();
  for (const r of roots) {
    const key = rootKey(r);
    if (key && !existingByKey.has(key)) existingByKey.set(key, r);
  }
  const paths: string[] = [];
  const added: string[] = [];
  const seen = new Set<string>();
  for (const rawPath of rawPaths) {
    const norm = normalizeRootPath(rawPath);
    if (!norm) continue;
    const key = rootKey(norm);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const existing = existingByKey.get(key);
    if (existing) {
      paths.push(existing);
    } else {
      existingByKey.set(key, norm);
      next.push(norm);
      added.push(norm);
      paths.push(norm);
    }
  }
  return { roots: next, paths, added };
}

export function removeProjectRoot(roots: readonly string[], path: string): string[] {
  const key = rootKey(path);
  return roots.filter((r) => rootKey(r) !== key);
}

export function normalizeRootGroups(raw: unknown): RootGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: RootGroup[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const g = item as Partial<RootGroup>;
    if (typeof g.id !== "string" || !g.id.trim()) continue;
    if (typeof g.name !== "string") continue;
    const name = g.name.trim();
    if (!name) continue;
    if (seenIds.has(g.id)) continue;
    seenIds.add(g.id);
    out.push({
      id: g.id,
      name,
      ...(g.collapsed ? { collapsed: true } : {}),
      ...(typeof g.parentId === "string" && g.parentId.trim() ? { parentId: g.parentId } : {}),
    });
  }
  const byId = new Map(out.map((g) => [g.id, g]));
  // Strip dangling, self-referencing, or cyclic parentId links.
  return out.map((g) => {
    if (!g.parentId) return g;
    if (g.parentId === g.id || !byId.has(g.parentId)) {
      const { parentId: _, ...rest } = g;
      return rest;
    }
    const visited = new Set<string>([g.id]);
    let cur: string | undefined = g.parentId;
    while (cur) {
      if (visited.has(cur)) {
        const { parentId: _, ...rest } = g;
        return rest;
      }
      visited.add(cur);
      cur = byId.get(cur)?.parentId;
    }
    return g;
  });
}

export function normalizeRootGroupMap(
  raw: unknown,
  validGroupIds?: ReadonlySet<string>,
): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "string" || !v) continue;
    if (validGroupIds && !validGroupIds.has(v)) continue;
    const normKey = rootKey(k);
    if (!normKey) continue;
    out[normKey] = v;
  }
  return out;
}

export function hasRootGroupName(
  groups: readonly RootGroup[],
  rawName: string,
  excludeId?: string,
  parentId: string | null = null,
): boolean {
  const target = rawName.trim().toLowerCase();
  if (!target) return false;
  const scope = parentId ?? null;
  return groups.some(
    (g) =>
      g.id !== excludeId &&
      (g.parentId ?? null) === scope &&
      g.name.trim().toLowerCase() === target,
  );
}

export function createRootGroup(
  groups: readonly RootGroup[],
  rawName: string,
  id = crypto.randomUUID(),
  parentId: string | null = null,
): { groups: RootGroup[]; group: RootGroup | null } {
  const name = rawName.trim();
  const validParentId =
    parentId && groups.some((g) => g.id === parentId) ? parentId : null;
  if (!name || hasRootGroupName(groups, name, undefined, validParentId))
    return { groups: groups as RootGroup[], group: null };
  const group: RootGroup = {
    id,
    name,
    ...(validParentId ? { parentId: validParentId } : {}),
  };
  return { groups: [...groups, group], group };
}

export function renameRootGroupById(
  groups: readonly RootGroup[],
  id: string,
  rawName: string,
): RootGroup[] {
  const name = rawName.trim();
  if (!name) return groups as RootGroup[];
  const idx = groups.findIndex((g) => g.id === id);
  if (idx === -1) return groups as RootGroup[];
  if (groups[idx].name === name) return groups as RootGroup[];
  if (hasRootGroupName(groups, name, id, groups[idx].parentId ?? null)) {
    return groups as RootGroup[];
  }
  return groups.map((g, i) => (i === idx ? { ...g, name } : g));
}

export function removeRootGroupById(
  groups: readonly RootGroup[],
  groupMap: Readonly<Record<string, string>>,
  id: string,
): { groups: RootGroup[]; groupMap: Record<string, string> } {
  const target = groups.find((g) => g.id === id);
  const hasGroup = Boolean(target);
  const promotedParentId = target?.parentId ?? undefined;
  let removedFromMap = false;
  const nextMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(groupMap)) {
    if (v === id) {
      removedFromMap = true;
    } else {
      nextMap[k] = v;
    }
  }
  if (!hasGroup && !removedFromMap) {
    return { groups: groups as RootGroup[], groupMap: groupMap as Record<string, string> };
  }
  const siblingNames = new Set(
    groups
      .filter((g) => g.id !== id && g.parentId === promotedParentId)
      .map((g) => g.name.trim().toLowerCase()),
  );
  const nextGroups = hasGroup
    ? groups
        .filter((g) => g.id !== id)
        .map((g) => {
          if (g.parentId !== id) return g;
          let name = g.name;
          for (let n = 2; siblingNames.has(name.trim().toLowerCase()); n++) {
            name = `${g.name} (${n})`;
          }
          siblingNames.add(name.toLowerCase());
          if (promotedParentId) return { ...g, name, parentId: promotedParentId };
          const { parentId: _, ...rest } = g;
          return { ...rest, name };
        })
    : (groups as RootGroup[]);
  return {
    groups: nextGroups,
    groupMap: removedFromMap ? nextMap : (groupMap as Record<string, string>),
  };
}

export function getRootGroupAncestors(groups: readonly RootGroup[], id: string): string[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const ancestors: string[] = [];
  const visited = new Set<string>([id]);
  let cur = byId.get(id)?.parentId;
  while (cur && !visited.has(cur) && byId.has(cur)) {
    visited.add(cur);
    ancestors.push(cur);
    cur = byId.get(cur)?.parentId;
  }
  return ancestors;
}

export function getRootGroupDescendants(groups: readonly RootGroup[], id: string): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const g of groups) {
    if (!g.parentId) continue;
    const list = childrenByParent.get(g.parentId);
    if (list) list.push(g.id);
    else childrenByParent.set(g.parentId, [g.id]);
  }
  const result: string[] = [];
  const visited = new Set<string>([id]);
  const stack = [...(childrenByParent.get(id) ?? [])];
  while (stack.length > 0) {
    const cur = stack.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    result.push(cur);
    const kids = childrenByParent.get(cur);
    if (kids) stack.unshift(...kids);
  }
  return result;
}

export function getRootGroupPathLabel(groups: readonly RootGroup[], id: string): string {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const group = byId.get(id);
  if (!group) return "";
  const ancestorNames = getRootGroupAncestors(groups, id)
    .reverse()
    .map((aid) => byId.get(aid)?.name ?? "")
    .filter(Boolean);
  return [...ancestorNames, group.name].join(" / ");
}

export function flattenRootGroupTree(
  groups: readonly RootGroup[],
): { group: RootGroup; depth: number; pathLabel: string }[] {
  const byParent = new Map<string | null, RootGroup[]>();
  const validIds = new Set(groups.map((g) => g.id));
  for (const g of groups) {
    const pid = g.parentId && validIds.has(g.parentId) && g.parentId !== g.id ? g.parentId : null;
    const list = byParent.get(pid);
    if (list) list.push(g);
    else byParent.set(pid, [g]);
  }
  const out: { group: RootGroup; depth: number; pathLabel: string }[] = [];
  const visited = new Set<string>();
  const visit = (parentId: string | null, depth: number, prefix: string) => {
    const list = byParent.get(parentId) ?? [];
    for (const g of list) {
      if (visited.has(g.id)) continue;
      visited.add(g.id);
      const pathLabel = prefix ? `${prefix} / ${g.name}` : g.name;
      out.push({ group: g, depth, pathLabel });
      visit(g.id, depth + 1, pathLabel);
    }
  };
  visit(null, 0, "");
  return out;
}

export function expandRootGroupWithAncestorsById(
  groups: readonly RootGroup[],
  id: string,
): RootGroup[] {
  const ids = new Set<string>([id, ...getRootGroupAncestors(groups, id)]);
  let changed = false;
  const next = groups.map((g) => {
    if (!ids.has(g.id) || !g.collapsed) return g;
    changed = true;
    const { collapsed: _, ...rest } = g;
    return rest;
  });
  return changed ? next : (groups as RootGroup[]);
}

export function filterRootGroupsAndRoots(
  roots: readonly string[],
  groups: readonly RootGroup[],
  groupMap: Readonly<Record<string, string>>,
  rawQuery: string,
): {
  matchedGroupIds: Set<string>;
  visibleGroupIds: Set<string>;
  visibleRoots: string[];
} {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return {
      matchedGroupIds: new Set<string>(),
      visibleGroupIds: new Set<string>(groups.map((g) => g.id)),
      visibleRoots: [...roots],
    };
  }

  // Build single-pass indices so filtering stays O(G + R).
  const byId = new Map<string, RootGroup>();
  const childrenByParent = new Map<string, string[]>();
  for (const g of groups) {
    byId.set(g.id, g);
    if (g.parentId) {
      const list = childrenByParent.get(g.parentId);
      if (list) list.push(g.id);
      else childrenByParent.set(g.parentId, [g.id]);
    }
  }

  const labelCache = new Map<string, string>();
  const getLabel = (id: string, visiting = new Set<string>()): string => {
    const cached = labelCache.get(id);
    if (cached !== undefined) return cached;
    const g = byId.get(id);
    if (!g || visiting.has(id)) return "";
    visiting.add(id);
    const parentLabel = g.parentId && byId.has(g.parentId) ? getLabel(g.parentId, visiting) : "";
    const label = parentLabel ? `${parentLabel} / ${g.name}` : g.name;
    labelCache.set(id, label);
    return label;
  };

  const addAncestors = (id: string, target: Set<string>) => {
    const visited = new Set<string>([id]);
    let cur = byId.get(id)?.parentId;
    while (cur && !visited.has(cur) && byId.has(cur)) {
      visited.add(cur);
      target.add(cur);
      cur = byId.get(cur)?.parentId;
    }
  };

  const addDescendants = (id: string, target: Set<string>) => {
    const stack = [...(childrenByParent.get(id) ?? [])];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (target.has(cur)) continue;
      target.add(cur);
      const kids = childrenByParent.get(cur);
      if (kids) stack.push(...kids);
    }
  };

  const matchedGroupIds = new Set<string>();
  const descendantMatchedGroupIds = new Set<string>();
  for (const g of groups) {
    const label = getLabel(g.id).toLowerCase();
    if (g.name.toLowerCase().includes(q) || label.includes(q)) {
      matchedGroupIds.add(g.id);
      descendantMatchedGroupIds.add(g.id);
      addDescendants(g.id, descendantMatchedGroupIds);
    }
  }

  const visibleGroupIds = new Set<string>(descendantMatchedGroupIds);
  for (const gid of matchedGroupIds) {
    addAncestors(gid, visibleGroupIds);
  }

  const visibleRoots: string[] = [];
  for (const r of roots) {
    const key = rootKey(r);
    const rawGid =
      key && Object.prototype.hasOwnProperty.call(groupMap, key) ? groupMap[key] : undefined;
    const gid = rawGid && byId.has(rawGid) ? rawGid : null;
    const matchesRoot = r.toLowerCase().includes(q) || pathBaseName(r).toLowerCase().includes(q);
    const inMatchedGroup = Boolean(gid && descendantMatchedGroupIds.has(gid));
    if (matchesRoot || inMatchedGroup) {
      visibleRoots.push(r);
      if (gid) {
        visibleGroupIds.add(gid);
        addAncestors(gid, visibleGroupIds);
      }
    }
  }

  return { matchedGroupIds, visibleGroupIds, visibleRoots };
}

export function assignRootGroup(
  groupMap: Readonly<Record<string, string>>,
  path: string,
  groupId: string | null,
): Record<string, string> {
  const key = rootKey(path);
  if (!key) return groupMap as Record<string, string>;
  const current = Object.prototype.hasOwnProperty.call(groupMap, key) ? groupMap[key] : undefined;
  if (!groupId) {
    if (current === undefined) return groupMap as Record<string, string>;
    const next = { ...groupMap };
    delete next[key];
    return next;
  }
  if (current === groupId) return groupMap as Record<string, string>;
  return { ...groupMap, [key]: groupId };
}

export function getRootGroupId(
  groupMap: Readonly<Record<string, string>>,
  groups: readonly RootGroup[],
  path: string,
): string | null {
  const key = rootKey(path);
  if (!key) return null;
  const id = Object.prototype.hasOwnProperty.call(groupMap, key) ? groupMap[key] : undefined;
  if (!id) return null;
  return groups.some((g) => g.id === id) ? id : null;
}

export function toggleRootGroupCollapsedById(
  groups: readonly RootGroup[],
  id: string,
): RootGroup[] {
  const idx = groups.findIndex((g) => g.id === id);
  if (idx === -1) return groups as RootGroup[];
  return groups.map((g, i) => {
    if (i !== idx) return g;
    if (!g.collapsed) return { ...g, collapsed: true };
    const { collapsed: _, ...rest } = g;
    return rest;
  });
}

export function setRootGroupCollapsedById(
  groups: readonly RootGroup[],
  id: string,
  collapsed: boolean,
): RootGroup[] {
  const idx = groups.findIndex((g) => g.id === id);
  if (idx === -1) return groups as RootGroup[];
  const target = groups[idx];
  if (Boolean(target.collapsed) === collapsed) return groups as RootGroup[];
  return groups.map((g, i) => {
    if (i !== idx) return g;
    if (collapsed) return { ...g, collapsed: true };
    const { collapsed: _, ...rest } = g;
    return rest;
  });
}

export function reorderRootGroupsList(
  groups: readonly RootGroup[],
  fromId: string,
  toId: string,
  position: "before" | "after" = "before",
): RootGroup[] {
  return reorderProfileGroupsList(groups, fromId, toId, position);
}

export function moveRootGroupInList(
  groups: readonly RootGroup[],
  groupId: string,
  delta: -1 | 1,
): RootGroup[] {
  const target = groups.find((g) => g.id === groupId);
  if (!target) return groups as RootGroup[];
  const scope = target.parentId ?? null;
  const siblings = groups.filter((g) => (g.parentId ?? null) === scope);
  const idx = siblings.findIndex((g) => g.id === groupId);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= siblings.length) {
    return groups as RootGroup[];
  }
  const neighbor = siblings[targetIdx];
  return reorderRootGroupsList(groups, groupId, neighbor.id, delta < 0 ? "before" : "after");
}

export function moveRootGroupToParent(
  groups: readonly RootGroup[],
  fromId: string,
  targetParentId: string | null,
  targetGroupId?: string,
  position: "before" | "after" = "after",
): RootGroup[] {
  const fromIdx = groups.findIndex((g) => g.id === fromId);
  if (fromIdx === -1) return groups as RootGroup[];
  const validParentId =
    targetParentId && groups.some((g) => g.id === targetParentId) ? targetParentId : null;
  if (validParentId === fromId) return groups as RootGroup[];
  if (validParentId && getRootGroupDescendants(groups, fromId).includes(validParentId)) {
    return groups as RootGroup[];
  }
  if (targetGroupId === fromId) return groups as RootGroup[];
  if (targetGroupId && getRootGroupDescendants(groups, fromId).includes(targetGroupId)) {
    return groups as RootGroup[];
  }

  const moving = groups[fromIdx];
  if (
    (moving.parentId ?? null) !== validParentId &&
    hasRootGroupName(groups, moving.name, fromId, validParentId)
  ) {
    return groups as RootGroup[];
  }
  const updated: RootGroup = validParentId
    ? { ...moving, parentId: validParentId }
    : (() => {
        const { parentId: _, ...rest } = moving;
        return rest;
      })();

  const remaining = groups.filter((g) => g.id !== fromId);
  let insertIdx = remaining.length;
  if (targetGroupId) {
    const tIdx = remaining.findIndex((g) => g.id === targetGroupId);
    if (tIdx !== -1) {
      insertIdx = position === "after" ? tIdx + 1 : tIdx;
    }
  }
  remaining.splice(insertIdx, 0, updated);

  // If moving into a parent group, ensure the parent is expanded so the moved group stays visible.
  const expanded =
    validParentId && !targetGroupId
      ? expandRootGroupWithAncestorsById(remaining, validParentId)
      : remaining;

  const unchanged =
    expanded.length === groups.length &&
    expanded.every(
      (g, i) =>
        g.id === groups[i].id &&
        (g.parentId ?? null) === (groups[i].parentId ?? null) &&
        Boolean(g.collapsed) === Boolean(groups[i].collapsed),
    );
  return unchanged ? (groups as RootGroup[]) : expanded;
}

export function partitionRootsByGroup(
  roots: readonly string[],
  groups: readonly RootGroup[],
  groupMap: Readonly<Record<string, string>>,
): {
  grouped: { group: RootGroup; roots: string[] }[];
  ungrouped: string[];
} {
  const buckets = new Map<string, string[]>();
  for (const g of groups) buckets.set(g.id, []);
  const ungrouped: string[] = [];
  for (const root of roots) {
    const key = rootKey(root);
    const gid = key && Object.prototype.hasOwnProperty.call(groupMap, key) ? groupMap[key] : null;
    if (gid && buckets.has(gid)) {
      buckets.get(gid)!.push(root);
    } else {
      ungrouped.push(root);
    }
  }
  return {
    grouped: groups.map((group) => ({ group, roots: buckets.get(group.id) ?? [] })),
    ungrouped,
  };
}

export function isRootPinned(pinned: readonly string[], path: string): boolean {
  const key = rootKey(path);
  if (!key) return false;
  return pinned.some((p) => rootKey(p) === key);
}

export function togglePinnedRoot(pinned: readonly string[], path: string): string[] {
  const norm = normalizeRootPath(path);
  if (!norm) return [...pinned];
  const key = rootKey(norm);
  if (pinned.some((p) => rootKey(p) === key)) {
    return pinned.filter((p) => rootKey(p) !== key);
  }
  return [...pinned, norm];
}

export function sortRootsPinnedFirst(
  roots: readonly string[],
  pinned: readonly string[],
): string[] {
  const pinnedKeys = new Set(pinned.map((p) => rootKey(p)).filter(Boolean));
  const favs: string[] = [];
  const rest: string[] = [];
  for (const r of roots) {
    if (pinnedKeys.has(rootKey(r))) favs.push(r);
    else rest.push(r);
  }
  return [...favs, ...rest];
}

export function reorderProjectRoots(
  roots: readonly string[],
  fromPath: string,
  toPath: string,
  position: "before" | "after" = "before",
): string[] {
  const fromKey = rootKey(fromPath);
  const toKey = rootKey(toPath);
  if (!fromKey || !toKey || fromKey === toKey) return [...roots];
  const fromIdx = roots.findIndex((r) => rootKey(r) === fromKey);
  const toIdx = roots.findIndex((r) => rootKey(r) === toKey);
  if (fromIdx === -1 || toIdx === -1) return [...roots];
  const next = [...roots];
  const [moved] = next.splice(fromIdx, 1);
  let targetIdx = next.findIndex((r) => rootKey(r) === toKey);
  if (position === "after") targetIdx += 1;
  next.splice(targetIdx, 0, moved);
  return next;
}

export function resolveRootDropSlot(
  rows: readonly { root: string; key: string; midY: number }[],
  draggingKey: string,
  clientY: number,
): { root: string; key: string; position: "before" | "after" } | null {
  const draggingIdx = rows.findIndex((r) => r.key === draggingKey);
  if (draggingIdx === -1 || rows.length < 2) return null;
  let insertIdx = rows.length;
  for (let i = 0; i < rows.length; i += 1) {
    if (clientY < rows[i].midY) {
      insertIdx = i;
      break;
    }
  }
  if (insertIdx === draggingIdx || insertIdx === draggingIdx + 1) return null;
  if (insertIdx < rows.length) {
    const target = rows[insertIdx];
    return { root: target.root, key: target.key, position: "before" };
  }
  const last = rows[rows.length - 1];
  return { root: last.root, key: last.key, position: "after" };
}

export function moveProjectRootInSection(
  roots: readonly string[],
  pinned: readonly string[],
  path: string,
  delta: -1 | 1,
  groups?: readonly RootGroup[],
  groupMap?: Readonly<Record<string, string>>,
): string[] {
  const key = rootKey(path);
  const ordered = sortRootsPinnedFirst(roots, pinned);
  const pinnedSet = new Set(pinned.map((p) => rootKey(p)).filter(Boolean));
  const inPinned = pinnedSet.has(key);
  let section: string[];
  if (inPinned || !groups || !groupMap) {
    section = ordered.filter((r) => pinnedSet.has(rootKey(r)) === inPinned);
  } else {
    const targetGroupId = getRootGroupId(groupMap, groups, path);
    section = ordered.filter(
      (r) => !pinnedSet.has(rootKey(r)) && getRootGroupId(groupMap, groups, r) === targetGroupId,
    );
  }
  const idx = section.findIndex((r) => rootKey(r) === key);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= section.length) return roots as string[];
  const target = section[targetIdx];
  return reorderProjectRoots(ordered, path, target, delta < 0 ? "before" : "after");
}

export function pathBaseName(path: string): string {
  const norm = normalizeRootPath(path);
  if (!norm) return "";
  if (/^[a-zA-Z]:\\$/.test(norm) || norm === "/") return norm;
  const parts = norm.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) || norm;
}

export function pathParentLabel(path: string): string {
  const norm = normalizeRootPath(path);
  if (!norm || /^[a-zA-Z]:\\$/.test(norm) || norm === "/") return "";
  if (/^\\\\[^\\/]+[\\/][^\\/]+$/.test(norm)) return "";
  const idx = Math.max(norm.lastIndexOf("\\"), norm.lastIndexOf("/"));
  if (idx < 0) return "";
  if (idx === 0) return "/";
  if (idx === 2 && /^[a-zA-Z]:/.test(norm)) return norm.slice(0, 3);
  return norm.slice(0, idx);
}

export function extractLegacyProfileRoots(profiles: readonly Profile[]): string[] {
  const found: string[] = [];
  for (const profile of profiles) {
    if (typeof profile.defaultCwd === "string" && isLegacyAbsoluteCwd(profile.defaultCwd)) {
      found.push(profile.defaultCwd);
    }
    for (const pane of profile.panes ?? []) {
      if (typeof pane?.cwd === "string" && isLegacyAbsoluteCwd(pane.cwd)) {
        found.push(pane.cwd);
      }
    }
  }
  return uniquePaths(found);
}

export function profileHasLegacyAbsoluteCwd(profile: Profile): boolean {
  return (
    isLegacyAbsoluteCwd(profile.defaultCwd) ||
    profile.panes.some((pane) => isLegacyAbsoluteCwd(pane.cwd))
  );
}

export function resolvePaneCwd(root: string, paneCwd: string): string {
  const base = normalizeRootPath(root);
  const sub = stripSurroundingQuotes(paneCwd);
  if (!base) return sub;
  const useBackslash = base.includes("\\") || isWindowsPath(base);
  const sep = useBackslash ? "\\" : "/";
  if (!sub) return base;

  let rel = sub;
  if (rel.includes("${workspaceFolder}")) {
    const expanded = rel.replace(/\$\{workspaceFolder\}/g, () => base);
    const normalizedExpanded = useBackslash
      ? expanded.startsWith("\\\\")
        ? `\\\\${expanded.slice(2).replace(/[\\/]+/g, "\\")}`
        : expanded.replace(/[\\/]+/g, "\\")
      : expanded.replace(/[\\/]+/g, "/");
    const basePrefix = useBackslash
      ? (base.startsWith("\\\\")
          ? `\\\\${base.slice(2).replace(/[\\/]+/g, "\\")}`
          : base.replace(/[\\/]+/g, "\\")
        ).replace(/\\+$/, "")
      : base.replace(/[\\/]+/g, "/").replace(/\/+$/, "");
    const cmpExp = isWindowsPath(base) ? normalizedExpanded.toLowerCase() : normalizedExpanded;
    const cmpBase = isWindowsPath(base) ? basePrefix.toLowerCase() : basePrefix;
    if (cmpExp === cmpBase) return base;
    if (cmpExp.startsWith(cmpBase + sep)) {
      rel = normalizedExpanded.slice(basePrefix.length + 1);
    } else {
      return base;
    }
  } else if (isAbsolutePath(rel)) {
    return base;
  }

  const rawSegments = rel.replace(/[\\/]+/g, "/").split("/");
  const safeSegments: string[] = [];
  for (const seg of rawSegments) {
    if (!seg || seg === ".") continue;
    // Block parent-directory traversal outside the selected project root
    if (seg === "..") return base;
    safeSegments.push(seg);
  }
  if (safeSegments.length === 0) return base;
  const joinedSub = safeSegments.join(sep);
  return base.endsWith(sep) ? `${base}${joinedSub}` : `${base}${sep}${joinedSub}`;
}

export function resolveWorkingDirectory(
  root: string,
  profileDefaultCwd = "",
  paneCwd = "",
): string {
  const chosen = paneCwd.trim() || profileDefaultCwd.trim();
  return resolvePaneCwd(root, chosen);
}

export function materializeProfile(
  profile: Profile,
  root: string,
): Omit<Profile, "panes"> & { root: string; panes: SessionPane[] } {
  const normalizedRoot = normalizeRootPath(root);
  return {
    ...profile,
    root: normalizedRoot,
    panes: profile.panes.map((pane) => {
      const resolvedSteps = getPaneSteps(pane).filter(
        (step) => step.command.trim().length > 0 || step.delaySecs > 0,
      );
      return {
        ...pane,
        root: normalizedRoot,
        cwd: resolveWorkingDirectory(normalizedRoot, profile.defaultCwd ?? "", pane.cwd),
        shell: resolvePaneShell(pane),
        command: stepsToCommandText(resolvedSteps),
        resolvedEnv: mergeEnv(profile.env, pane.env),
        resolvedSteps,
        executionMode: pane.executionMode === "continue" ? "continue" : "sequential",
        color: pane.color || profile.color || "",
      };
    }),
  };
}

export function toTerminalPayload(pane: SessionPane): TerminalPanePayload {
  const steps = pane.resolvedSteps ?? getPaneSteps(pane);
  return {
    cwd: pane.cwd,
    ...(pane.root ? { root: pane.root } : {}),
    shell: resolvePaneShell(pane),
    command: pane.command,
    env: pane.resolvedEnv ?? parseEnvText(pane.env),
    steps: steps.map((s) => ({
      action: s.action,
      command: s.action === "type" ? sanitizeTypeCommand(s.command) : s.command,
      delaySecs: clampDelaySecs(s.delaySecs),
    })),
    executionMode: pane.executionMode === "continue" ? "continue" : "sequential",
  };
}

function normalizeStoredRoots(raw: unknown): string[] {
  return Array.isArray(raw) ? uniquePaths(raw.filter((x) => typeof x === "string")) : [];
}

function readTerminalList(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
}

export function readPinnedProfiles() {
  return normalizeProfiles(readTerminalList("rbox.profiles"))
    .filter((profile) => profile.pinned)
    .map(({ id, name, icon, color }) => ({ id, name, icon, color }));
}

export function readPinnedRoots() {
  const pinned = normalizeStoredRoots(readTerminalList("rbox.terminalPinnedRoots"));
  return loadInitialRoots().filter((root) => isRootPinned(pinned, root));
}

function loadInitialRoots(): string[] {
  try {
    const raw = localStorage.getItem("rbox.terminalRoots");
    if (raw !== null) {
      return normalizeStoredRoots(JSON.parse(raw));
    }
    const rawProfiles = localStorage.getItem("rbox.profiles");
    if (rawProfiles) {
      return extractLegacyProfileRoots(normalizeProfiles(JSON.parse(rawProfiles)));
    }
  } catch {
    // ignore invalid localStorage data
  }
  return [];
}
function normalizeJobs(raw: unknown): Job[] {
  if (!Array.isArray(raw)) return [];
  const out: Job[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const j = item as Partial<Job>;
    if (typeof j.id !== "string" || !j.id || typeof j.name !== "string") continue;
    if (!j.pane || typeof j.pane !== "object") continue;
    const mode = j.mode === "daily" || j.mode === "interval" ? j.mode : "once";
    const minutes =
      typeof j.minutes === "number" && Number.isFinite(j.minutes)
        ? Math.max(1, Math.min(525600, Math.round(j.minutes)))
        : 15;
    const next = typeof j.next === "number" && Number.isFinite(j.next) ? j.next : 0;
    out.push({
      id: j.id,
      name: j.name,
      pane: j.pane,
      mode,
      minutes,
      next,
      enabled: Boolean(j.enabled) && next > 0,
      ...(typeof j.last === "string" ? { last: j.last } : {}),
    });
  }
  return out;
}

export function nextRun(job: Job, now: number) {
  if (job.mode === "once") return null;
  const safeNow = Number.isFinite(now) ? now : Date.now();
  if (job.mode === "interval") {
    const safeMinutes = Number.isFinite(job.minutes) ? Math.max(1, job.minutes) : 1;
    const step = safeMinutes * 60000;
    if (!Number.isFinite(job.next) || job.next <= 0 || safeNow < job.next) {
      return safeNow + step;
    }
    return job.next + (1 + Math.floor((safeNow - job.next) / step)) * step;
  }
  const baseMs = Number.isFinite(job.next) && job.next > 0 ? job.next : safeNow;
  const next = new Date(safeNow);
  const start = new Date(baseMs);
  next.setHours(start.getHours(), start.getMinutes(), 0, 0);
  if (+next <= safeNow) next.setDate(next.getDate() + 1);
  return +next;
}

function safeWriteLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function useLocal<T>(key: string, initial: T, normalize?: (value: unknown) => T) {
  const [value, set] = useState<T>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("rbox." + key) ?? "null") ?? initial;
      return normalize ? normalize(stored) : stored;
    } catch {
      return initial;
    }
  });
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    safeWriteLocal("rbox." + key, value);
  }, [key, value]);
  return [value, set] as const;
}
export function useWorkbench(
  select: (tool: Tool) => void,
  notify: (kind: "error" | "info" | "success", text: string) => void,
) {
  const [apps, setApps] = useLocal<Shortcut[]>("apps", [], normalizeShortcuts);
  const [profiles, setProfiles] = useLocal<Profile[]>("profiles", [], normalizeProfiles);
  const [profileGroups, setProfileGroups] = useLocal<ProfileGroup[]>(
    "terminalProfileGroups",
    [],
    normalizeRootGroups,
  );
  const orderedProfiles = useMemo(() => sortProfilesPinnedFirst(profiles), [profiles]);
  const effectiveProfileGroups = useMemo(
    () => mergeProfileGroups(profileGroups, orderedProfiles),
    [profileGroups, orderedProfiles],
  );
  const profilesRef = useRef(orderedProfiles);
  const profileGroupsRef = useRef(profileGroups);
  const effectiveProfileGroupsRef = useRef(effectiveProfileGroups);
  profilesRef.current = orderedProfiles;
  profileGroupsRef.current = profileGroups;
  effectiveProfileGroupsRef.current = effectiveProfileGroups;
  const togglePinProfile = useCallback(
    (id: string) => {
      setProfiles((prev) => toggleProfilePinned(prev, id));
    },
    [setProfiles],
  );
  const addProfileGroup = useCallback(
    (rawName: string) => {
      const trimmed = rawName.trim();
      if (!trimmed || hasProfileGroupName(effectiveProfileGroupsRef.current, trimmed)) return null;
      const group: ProfileGroup = { id: crypto.randomUUID(), name: trimmed };
      const next = [...profileGroupsRef.current, group];
      profileGroupsRef.current = next;
      setProfileGroups(next);
      return group;
    },
    [setProfileGroups],
  );
  const renameProfileGroup = useCallback(
    (id: string, rawName: string) => {
      const res = renameProfileGroupInState(
        profileGroupsRef.current,
        effectiveProfileGroupsRef.current,
        profilesRef.current,
        id,
        rawName,
      );
      if (res.groups !== profileGroupsRef.current) {
        profileGroupsRef.current = res.groups;
        setProfileGroups(res.groups);
      }
      if (res.profiles !== profilesRef.current) {
        profilesRef.current = res.profiles;
        setProfiles(res.profiles);
      }
    },
    [setProfileGroups, setProfiles],
  );
  const removeProfileGroup = useCallback(
    (id: string) => {
      const res = removeProfileGroupInState(
        profileGroupsRef.current,
        effectiveProfileGroupsRef.current,
        profilesRef.current,
        id,
      );
      if (res.groups !== profileGroupsRef.current) {
        profileGroupsRef.current = res.groups;
        setProfileGroups(res.groups);
      }
      if (res.profiles !== profilesRef.current) {
        profilesRef.current = res.profiles;
        setProfiles(res.profiles);
      }
    },
    [setProfileGroups, setProfiles],
  );
  const toggleProfileGroup = useCallback(
    (id: string) => {
      setProfileGroups((prev) => {
        const hasStored = prev.some((g) => g.id === id);
        const base = hasStored
          ? prev
          : (() => {
              const found = effectiveProfileGroupsRef.current.find((g) => g.id === id);
              return found ? [...prev, found] : prev;
            })();
        const next = toggleRootGroupCollapsedById(base, id);
        profileGroupsRef.current = next;
        return next;
      });
    },
    [setProfileGroups],
  );
  const expandProfileGroup = useCallback(
    (idOrName: string) => {
      const group =
        effectiveProfileGroupsRef.current.find((g) => g.id === idOrName) ??
        resolveProfileGroup(effectiveProfileGroupsRef.current, idOrName);
      if (!group || !group.collapsed) return;
      setProfileGroups((prev) => {
        const next = setRootGroupCollapsedById(prev, group.id, false);
        profileGroupsRef.current = next;
        return next;
      });
    },
    [setProfileGroups],
  );
  const setProfileGroup = useCallback(
    (profileId: string, groupName: string | null) => {
      const trimmed = groupName?.trim() || null;
      const canonical = trimmed
        ? (resolveProfileGroup(effectiveProfileGroupsRef.current, trimmed)?.name ?? trimmed)
        : null;
      setProfiles((prev) => assignProfileGroup(prev, profileId, canonical));
      if (canonical) expandProfileGroup(canonical);
    },
    [expandProfileGroup, setProfiles],
  );
  const reorderProfiles = useCallback(
    (fromId: string, toId: string, position: "before" | "after" = "before") => {
      setProfiles((prev) => {
        const ordered = sortProfilesPinnedFirst(prev);
        const from = ordered.find((p) => p.id === fromId);
        const to = ordered.find((p) => p.id === toId);
        if (!from || !to || Boolean(from.pinned) !== Boolean(to.pinned)) return prev;
        return reorderProfilesList(ordered, fromId, toId, position);
      });
    },
    [setProfiles],
  );
  const moveProfileToGroup = useCallback(
    (
      fromId: string,
      targetGroupName: string | null,
      toId?: string,
      position: "before" | "after" = "before",
    ) => {
      const trimmed = targetGroupName?.trim() || null;
      const canonical = trimmed
        ? (resolveProfileGroup(effectiveProfileGroupsRef.current, trimmed)?.name ?? trimmed)
        : null;
      setProfiles((prev) => {
        const ordered = sortProfilesPinnedFirst(prev);
        if (toId) {
          const from = ordered.find((p) => p.id === fromId);
          const to = ordered.find((p) => p.id === toId);
          if (!from || !to || Boolean(from.pinned) !== Boolean(to.pinned)) return prev;
        }
        return moveProfileToGroupInList(ordered, fromId, canonical, toId, position);
      });
      if (canonical) expandProfileGroup(canonical);
    },
    [expandProfileGroup, setProfiles],
  );
  const moveProfile = useCallback(
    (profileId: string, delta: -1 | 1) => {
      setProfiles((prev) =>
        moveProfileInSection(prev, profileId, delta, effectiveProfileGroupsRef.current),
      );
    },
    [setProfiles],
  );
  const reorderProfileGroups = useCallback(
    (fromId: string, toId: string, position: "before" | "after" = "before") => {
      const base = effectiveProfileGroupsRef.current;
      const next = reorderProfileGroupsList(base, fromId, toId, position);
      if (next !== base) {
        profileGroupsRef.current = next;
        setProfileGroups(next);
      }
    },
    [setProfileGroups],
  );
  const moveProfileGroup = useCallback(
    (groupId: string, delta: -1 | 1) => {
      const base = effectiveProfileGroupsRef.current;
      const next = moveProfileGroupInList(base, groupId, delta);
      if (next !== base) {
        profileGroupsRef.current = next;
        setProfileGroups(next);
      }
    },
    [setProfileGroups],
  );
  const [rawJobs, setRawJobs] = useLocal<Job[]>("jobs", []);
  const jobs = useMemo(() => normalizeJobs(rawJobs), [rawJobs]);
  const setJobs = useCallback(
    (updater: Job[] | ((prev: Job[]) => Job[])) => {
      setRawJobs((prev) => {
        const clean = normalizeJobs(prev);
        return typeof updater === "function" ? updater(clean) : normalizeJobs(updater);
      });
    },
    [setRawJobs],
  );
  const [roots, setRoots] = useState<string[]>(loadInitialRoots);
  const [pinnedRoots, setPinnedRoots] = useLocal<string[]>(
    "terminalPinnedRoots",
    [],
    normalizeStoredRoots,
  );
  const [rootGroups, setRootGroups] = useLocal<RootGroup[]>(
    "terminalRootGroups",
    [],
    normalizeRootGroups,
  );
  const [rawRootGroupMap, setRawRootGroupMap] = useLocal<Record<string, string>>(
    "terminalRootGroupMap",
    {},
    (value) => normalizeRootGroupMap(value),
  );
  const rootGroupMap = useMemo(() => {
    const validIds = new Set(rootGroups.map((g) => g.id));
    return normalizeRootGroupMap(rawRootGroupMap, validIds);
  }, [rawRootGroupMap, rootGroups]);
  const [rawSelectedRoot, setRawSelectedRoot] = useLocal<string>(
    "terminalSelectedRoot",
    "",
    (value) => (typeof value === "string" ? normalizeRootPath(value) : ""),
  );
  const rootsRef = useRef(roots);
  const pinnedRootsRef = useRef(pinnedRoots);
  const rootGroupsRef = useRef(rootGroups);
  const rootGroupMapRef = useRef(rootGroupMap);
  const selectedRootRef = useRef(rawSelectedRoot);
  rootsRef.current = roots;
  pinnedRootsRef.current = pinnedRoots;
  rootGroupsRef.current = rootGroups;
  rootGroupMapRef.current = rootGroupMap;
  selectedRootRef.current = rawSelectedRoot;
  useEffect(() => {
    safeWriteLocal("rbox.terminalRoots", roots);
  }, [roots]);
  const orderedRoots = useMemo(
    () => sortRootsPinnedFirst(roots, pinnedRoots),
    [roots, pinnedRoots],
  );
  const selectedRoot =
    (rawSelectedRoot && orderedRoots.find((r) => rootKey(r) === rootKey(rawSelectedRoot))) ||
    orderedRoots[0] ||
    "";
  const setSelectedRoot = useCallback(
    (path: string) => {
      selectedRootRef.current = normalizeRootPath(path);
      setRawSelectedRoot(selectedRootRef.current);
    },
    [setRawSelectedRoot],
  );
  const applyRootGroupChange = useCallback(
    (path: string, groupId: string | null) => {
      const validGroup =
        groupId && rootGroupsRef.current.some((g) => g.id === groupId) ? groupId : null;
      const nextMap = assignRootGroup(rootGroupMapRef.current, path, validGroup);
      if (nextMap !== rootGroupMapRef.current) {
        rootGroupMapRef.current = nextMap;
        setRawRootGroupMap(nextMap);
      }
      if (validGroup) {
        setRootGroups((prev) => {
          const next = expandRootGroupWithAncestorsById(prev, validGroup);
          rootGroupsRef.current = next;
          return next;
        });
      }
    },
    [setRawRootGroupMap, setRootGroups],
  );
  const addRoot = useCallback(
    (rawPath: string, groupId?: string | null) => {
      const res = addProjectRoot(rootsRef.current, rawPath);
      rootsRef.current = res.roots;
      setRoots(res.roots);
      if (res.path) {
        selectedRootRef.current = res.path;
        setRawSelectedRoot(res.path);
        if (groupId !== undefined) {
          applyRootGroupChange(res.path, groupId);
        }
      }
      return res.path;
    },
    [applyRootGroupChange, setRawSelectedRoot],
  );
  const addRoots = useCallback(
    (rawPaths: readonly string[], groupId?: string | null) => {
      const res = addProjectRoots(rootsRef.current, rawPaths);
      if (res.paths.length === 0) return res;
      if (res.added.length > 0) {
        rootsRef.current = res.roots;
        setRoots(res.roots);
      }
      const nextSelected = res.added[0] ?? res.paths[0];
      if (nextSelected) {
        selectedRootRef.current = nextSelected;
        setRawSelectedRoot(nextSelected);
      }
      if (groupId !== undefined) {
        const validGroup =
          groupId && rootGroupsRef.current.some((g) => g.id === groupId) ? groupId : null;
        if (validGroup) {
          let nextMap = rootGroupMapRef.current;
          for (const p of res.paths) {
            nextMap = assignRootGroup(nextMap, p, validGroup);
          }
          if (nextMap !== rootGroupMapRef.current) {
            rootGroupMapRef.current = nextMap;
            setRawRootGroupMap(nextMap);
          }
          setRootGroups((prev) => {
            const next = expandRootGroupWithAncestorsById(prev, validGroup);
            rootGroupsRef.current = next;
            return next;
          });
        }
      }
      return res;
    },
    [setRawRootGroupMap, setRawSelectedRoot, setRootGroups],
  );
  const removeRoot = useCallback(
    (path: string) => {
      const next = removeProjectRoot(rootsRef.current, path);
      rootsRef.current = next;
      setRoots(next);
      const nextPinned = removeProjectRoot(pinnedRootsRef.current, path);
      pinnedRootsRef.current = nextPinned;
      setPinnedRoots(nextPinned);
      const nextMap = assignRootGroup(rootGroupMapRef.current, path, null);
      if (nextMap !== rootGroupMapRef.current) {
        rootGroupMapRef.current = nextMap;
        setRawRootGroupMap(nextMap);
      }
      if (rootKey(selectedRootRef.current) === rootKey(path)) {
        const nextOrdered = sortRootsPinnedFirst(next, nextPinned);
        const fallback = nextOrdered[0] ?? "";
        selectedRootRef.current = fallback;
        setRawSelectedRoot(fallback);
      }
    },
    [setPinnedRoots, setRawRootGroupMap, setRawSelectedRoot],
  );
  const addRootGroup = useCallback(
    (rawName: string, parentId?: string | null) => {
      const res = createRootGroup(rootGroupsRef.current, rawName, undefined, parentId ?? null);
      if (!res.group) return null;
      const nextGroups = res.group.parentId
        ? expandRootGroupWithAncestorsById(res.groups, res.group.parentId)
        : res.groups;
      rootGroupsRef.current = nextGroups;
      setRootGroups(nextGroups);
      return res.group;
    },
    [setRootGroups],
  );
  const renameRootGroup = useCallback(
    (id: string, rawName: string) => {
      setRootGroups((prev) => {
        const next = renameRootGroupById(prev, id, rawName);
        rootGroupsRef.current = next;
        return next;
      });
    },
    [setRootGroups],
  );
  const removeRootGroup = useCallback(
    (id: string) => {
      const res = removeRootGroupById(rootGroupsRef.current, rootGroupMapRef.current, id);
      if (res.groups !== rootGroupsRef.current) {
        rootGroupsRef.current = res.groups;
        setRootGroups(res.groups);
      }
      if (res.groupMap !== rootGroupMapRef.current) {
        rootGroupMapRef.current = res.groupMap;
        setRawRootGroupMap(res.groupMap);
      }
    },
    [setRawRootGroupMap, setRootGroups],
  );
  const toggleRootGroup = useCallback(
    (id: string) => {
      setRootGroups((prev) => {
        const next = toggleRootGroupCollapsedById(prev, id);
        rootGroupsRef.current = next;
        return next;
      });
    },
    [setRootGroups],
  );
  const expandRootGroup = useCallback(
    (id: string) => {
      setRootGroups((prev) => {
        const next = expandRootGroupWithAncestorsById(prev, id);
        rootGroupsRef.current = next;
        return next;
      });
    },
    [setRootGroups],
  );
  const reorderRootGroups = useCallback(
    (fromId: string, toId: string, position: "before" | "after" = "before") => {
      setRootGroups((prev) => {
        const next = reorderRootGroupsList(prev, fromId, toId, position);
        rootGroupsRef.current = next;
        return next;
      });
    },
    [setRootGroups],
  );
  const moveRootGroup = useCallback(
    (groupId: string, delta: -1 | 1) => {
      setRootGroups((prev) => {
        const next = moveRootGroupInList(prev, groupId, delta);
        rootGroupsRef.current = next;
        return next;
      });
    },
    [setRootGroups],
  );
  const moveRootGroupParent = useCallback(
    (
      fromId: string,
      targetParentId: string | null,
      targetGroupId?: string,
      position: "before" | "after" = "after",
    ) => {
      setRootGroups((prev) => {
        const next = moveRootGroupToParent(prev, fromId, targetParentId, targetGroupId, position);
        rootGroupsRef.current = next;
        return next;
      });
    },
    [setRootGroups],
  );
  const setRootGroup = useCallback(
    (path: string, groupId: string | null) => {
      applyRootGroupChange(path, groupId);
    },
    [applyRootGroupChange],
  );
  const moveRootToGroup = useCallback(
    (
      fromPath: string,
      targetGroupId: string | null,
      toPath?: string,
      position: "before" | "after" = "before",
    ) => {
      applyRootGroupChange(fromPath, targetGroupId);
      if (toPath && rootKey(fromPath) !== rootKey(toPath)) {
        setRoots((prev) => {
          const next = reorderProjectRoots(
            sortRootsPinnedFirst(prev, pinnedRootsRef.current),
            fromPath,
            toPath,
            position,
          );
          rootsRef.current = next;
          return next;
        });
      }
    },
    [applyRootGroupChange],
  );
  const togglePinRoot = useCallback(
    (path: string) => {
      setPinnedRoots((prev) => togglePinnedRoot(prev, path));
    },
    [setPinnedRoots],
  );
  const reorderRoots = useCallback(
    (fromPath: string, toPath: string, position: "before" | "after" = "before") => {
      setRoots((prev) => {
        const pinned = pinnedRootsRef.current;
        const fromPinned = isRootPinned(pinned, fromPath);
        const toPinned = isRootPinned(pinned, toPath);
        if (fromPinned !== toPinned) return prev;
        const next = reorderProjectRoots(
          sortRootsPinnedFirst(prev, pinned),
          fromPath,
          toPath,
          position,
        );
        rootsRef.current = next;
        return next;
      });
    },
    [],
  );
  const moveRoot = useCallback((path: string, delta: -1 | 1) => {
    setRoots((prev) => {
      const next = moveProjectRootInSection(
        prev,
        pinnedRootsRef.current,
        path,
        delta,
        rootGroupsRef.current,
        rootGroupMapRef.current,
      );
      rootsRef.current = next;
      return next;
    });
  }, []);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [active, setActive] = useState("");
  const activeTerminal = useRef<{ focus(): void } | null>(null);
  const activeJobId = sessions.find((s) => s.id === active)?.jobId;
  const showOutput = (id: string) => {
    if (id === active) activeTerminal.current?.focus();
    else setActive(id);
    select("terminal");
  };
  const running = useRef(new Set<string>());
  const launch = useCallback(
    (app: Shortcut) =>
      invoke("launch_app", { path: app.path }).catch((e) => notify("error", String(e))),
    [notify],
  );
  const start = useCallback(
    (
      profile: Omit<Profile, "panes"> & {
        panes: SessionPane[];
        root?: string;
        startedAt?: number;
        kind?: "shell" | "ai";
      },
      jobId?: string,
    ) => {
      const id = crypto.randomUUID();
      setSessions((prev) => [
        ...prev.filter((s) => !jobId || s.jobId !== jobId),
        { ...profile, id, jobId, startedAt: profile.startedAt ?? Date.now() },
      ]);
      if (!jobId) {
        if (profile.root) setRawSelectedRoot(normalizeRootPath(profile.root));
        setActive(id);
        select("terminal");
      } else if (jobId === activeJobId) {
        // Keep following the visible job when the next run replaces its output.
        setActive(id);
      }
      return id;
    },
    [activeJobId, select, setRawSelectedRoot],
  );
  const startOnRoot = useCallback(
    (profile: Profile, root: string, opts?: StartProfileOptions) => {
      const target = normalizeRootPath(root);
      if (!target) {
        if (!opts?.isStartup) {
          notify("info", "Add or select a directory first to run this profile.");
          select("terminal");
        }
        return null;
      }

      if (!opts?.skipConfirm) {
        const shouldAsk = opts?.isStartup
          ? Boolean(profile.askBeforeRunOnStartup)
          : Boolean(profile.askBeforeRun);
        if (shouldAsk) {
          const envKeys = Array.from(
            new Set([
              ...Object.keys(parseEnvText(profile.env)),
              ...profile.panes.flatMap((p) => Object.keys(parseEnvText(p.env))),
            ]),
          );
          const blockedKeys = envKeys.filter((k) => BLOCKED_ENV_KEYS.has(k.trim().toUpperCase()));
          const cmdLines = profile.panes
            .flatMap((p) =>
              getPaneSteps(p)
                .filter((s) => s.command.trim().length > 0)
                .map((s) => `  [${s.action}] ${s.command.trim()}`),
            )
            .slice(0, 8);
          const detailLines: string[] = [];
          if (cmdLines.length > 0) {
            detailLines.push("Commands:", ...cmdLines);
          }
          if (envKeys.length > 0) {
            if (detailLines.length > 0) detailLines.push("");
            detailLines.push(`Env vars: ${envKeys.join(", ")}`);
          }
          if (blockedKeys.length > 0) {
            if (detailLines.length > 0) detailLines.push("");
            detailLines.push(`Blocked env vars detected: ${blockedKeys.join(", ")}`);
          }
          void confirmDialog({
            title: opts?.isStartup
              ? `Run "${profile.name}" on startup?`
              : `Run "${profile.name}"?`,
            message: [`Directory: ${target}`, ...(detailLines.length > 0 ? ["", ...detailLines] : [])].join(
              "\n",
            ),
            confirmLabel: "Run profile",
            tone: blockedKeys.length > 0 ? "warning" : "default",
          }).then((ok) => {
            if (ok) start(materializeProfile(profile, target));
          });
          return null;
        }
      }

      return start(materializeProfile(profile, target));
    },
    [notify, select, start],
  );
  const run = useCallback(
    (job: Job) => {
      if (!SCHEDULED_JOBS_ENABLED) return;
      if (running.current.has(job.id)) {
        notify("info", job.name + " is still running");
        return;
      }
      running.current.add(job.id);
      const id = start(
        {
          id: job.id,
          name: job.name,
          panes: [job.pane],
          split: false,
          root: normalizeRootPath(job.pane.cwd),
        },
        job.id,
      );
      setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, last: "Running" } : j)));
      return id;
    },
    [start, setJobs, notify],
  );
  const finish = useCallback(
    (id: string, jobId: string | undefined, code: number) => {
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ended: true } : s)));
      if (jobId) {
        running.current.delete(jobId);
        const status = code === 0 ? "Completed" : code === -1 ? "Stopped" : "Failed (" + code + ")";
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId ? { ...j, last: status + " · " + new Date().toLocaleString() } : j,
          ),
        );
        notify(code === 0 ? "success" : "info", "Scheduled job · " + status);
      }
    },
    [setJobs, notify],
  );
  useEffect(() => {
    if (!SCHEDULED_JOBS_ENABLED) return;
    const due = jobs.reduce<Job | undefined>(
      (first, job) =>
        job.enabled &&
        Number.isFinite(job.next) &&
        job.next > 0 &&
        (!first || job.next < first.next)
          ? job
          : first,
      undefined,
    );
    if (!due) return;
    let timer: number;
    const check = () => {
      const now = Date.now();
      if (now < due.next) {
        timer = window.setTimeout(check, Math.min(60000, due.next - now));
        return;
      }
      const next = nextRun(due, now);
      setJobs((prev) =>
        prev.map((j) =>
          j.id === due.id
            ? {
                ...j,
                enabled: next !== null && Number.isFinite(next),
                next: next !== null && Number.isFinite(next) ? next : j.next,
              }
            : j,
        ),
      );
      run(due);
    };
    timer = window.setTimeout(check, Math.max(0, Math.min(due.next - Date.now(), 60000)));
    return () => window.clearTimeout(timer);
  }, [jobs, run, setJobs]);
  return useMemo(
    () => ({
      apps,
      setApps,
      launch,
      profiles: orderedProfiles,
      setProfiles,
      togglePinProfile,
      profileGroups: effectiveProfileGroups,
      addProfileGroup,
      renameProfileGroup,
      removeProfileGroup,
      toggleProfileGroup,
      expandProfileGroup,
      setProfileGroup,
      reorderProfiles,
      moveProfileToGroup,
      moveProfile,
      reorderProfileGroups,
      moveProfileGroup,
      roots: orderedRoots,
      pinnedRoots,
      rootGroups,
      rootGroupMap,
      addRootGroup,
      renameRootGroup,
      removeRootGroup,
      toggleRootGroup,
      expandRootGroup,
      reorderRootGroups,
      moveRootGroup,
      moveRootGroupParent,
      setRootGroup,
      moveRootToGroup,
      selectedRoot,
      setSelectedRoot,
      addRoot,
      addRoots,
      removeRoot,
      togglePinRoot,
      reorderRoots,
      moveRoot,
      jobs,
      setJobs,
      run,
      start,
      startOnRoot,
      sessions,
      setSessions,
      active,
      setActive,
      activeTerminal,
      finish,
      showOutput,
    }),
    [
      active,
      activeTerminal,
      addProfileGroup,
      addRoot,
      addRootGroup,
      addRoots,
      apps,
      effectiveProfileGroups,
      expandProfileGroup,
      expandRootGroup,
      finish,
      jobs,
      launch,
      moveProfile,
      moveProfileGroup,
      moveProfileToGroup,
      moveRoot,
      moveRootGroup,
      moveRootGroupParent,
      moveRootToGroup,
      orderedProfiles,
      orderedRoots,
      pinnedRoots,
      removeProfileGroup,
      removeRoot,
      removeRootGroup,
      renameProfileGroup,
      renameRootGroup,
      reorderProfileGroups,
      reorderProfiles,
      reorderRootGroups,
      reorderRoots,
      rootGroupMap,
      rootGroups,
      run,
      selectedRoot,
      sessions,
      setActive,
      setApps,
      setJobs,
      setProfileGroup,
      setProfiles,
      setRootGroup,
      setSelectedRoot,
      setSessions,
      showOutput,
      start,
      startOnRoot,
      togglePinProfile,
      togglePinRoot,
      toggleProfileGroup,
      toggleRootGroup,
    ],
  );
}
export function isTerminalCopyShortcut(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "isComposing">,
): boolean {
  if (e.altKey || e.isComposing || e.key.toLowerCase() !== "c") return false;
  return (e.ctrlKey && e.shiftKey && !e.metaKey) || (e.metaKey && !e.ctrlKey && !e.shiftKey);
}

export function isTerminalPasteShortcut(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "isComposing">,
): boolean {
  if (e.altKey || e.isComposing || e.key.toLowerCase() !== "v") return false;
  return (e.ctrlKey && !e.metaKey) || (e.metaKey && !e.ctrlKey && !e.shiftKey);
}

export function isTerminalInterruptShortcut(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  return e.key.toLowerCase() === "c" || e.code === "KeyC";
}

export interface TerminalUrlMatch {
  url: string;
  start: number;
  end: number;
}

const TERMINAL_URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

function trimTrailingUrlPunctuation(raw: string): string {
  let end = raw.length;
  const excess: Record<string, number> = {};
  while (end > 0) {
    const ch = raw[end - 1];
    if (".,;:!?'\"".includes(ch)) {
      end -= 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      if (excess[ch] === undefined) {
        const open = ch === ")" ? "(" : ch === "]" ? "[" : "{";
        excess[ch] = 0;
        for (let i = 0; i < end; i++) {
          if (raw[i] === ch) excess[ch]++;
          else if (raw[i] === open) excess[ch]--;
        }
      }
      if (excess[ch] > 0) {
        excess[ch]--;
        end -= 1;
        continue;
      }
    }
    break;
  }
  return raw.slice(0, end);
}

export function findTerminalUrls(text: string): TerminalUrlMatch[] {
  const matches: TerminalUrlMatch[] = [];
  TERMINAL_URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TERMINAL_URL_RE.exec(text)) !== null) {
    const url = trimTrailingUrlPunctuation(m[0]);
    if (!url) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (!parsed.hostname) continue;
    } catch {
      continue;
    }
    matches.push({ url, start: m.index, end: m.index + url.length });
  }
  return matches;
}

export function isTerminalLinkClick(
  e: Pick<MouseEvent, "button" | "ctrlKey" | "metaKey">,
): boolean {
  return e.button === 0 && (e.ctrlKey || e.metaKey);
}

export type Workbench = ReturnType<typeof useWorkbench>;
