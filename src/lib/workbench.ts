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

import {
  type Shortcut,
  type RootGroup,
  type ProfileGroup,
  type StartProfileOptions,
  type SessionPane,
  type Profile,
  type Job,
  type Session,
  BLOCKED_ENV_KEYS,
  parseEnvText,
  getPaneSteps,
  normalizeProfiles,
  sortProfilesPinnedFirst,
  toggleProfilePinned,
  hasProfileGroupName,
  mergeProfileGroups,
  resolveProfileGroup,
  assignProfileGroup,
  reorderProfilesList,
  moveProfileToGroupInList,
  moveProfileInSection,
  reorderProfileGroupsList,
  moveProfileGroupInList,
  renameProfileGroupInState,
  removeProfileGroupInState,
  normalizeRootPath,
  rootKey,
  uniquePaths,
  addProjectRoot,
  addProjectRoots,
  removeProjectRoot,
  normalizeRootGroups,
  normalizeRootGroupMap,
  createRootGroup,
  renameRootGroupById,
  removeRootGroupById,
  expandRootGroupWithAncestorsById,
  assignRootGroup,
  toggleRootGroupCollapsedById,
  setRootGroupCollapsedById,
  reorderRootGroupsList,
  moveRootGroupInList,
  moveRootGroupToParent,
  isRootPinned,
  togglePinnedRoot,
  sortRootsPinnedFirst,
  reorderProjectRoots,
  moveProjectRootInSection,
  extractLegacyProfileRoots,
  materializeProfile,
} from "./terminalProfiles";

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
export * from "./terminalProfiles";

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
            title: opts?.isStartup ? `Run "${profile.name}" on startup?` : `Run "${profile.name}"?`,
            message: [
              `Directory: ${target}`,
              ...(detailLines.length > 0 ? ["", ...detailLines] : []),
            ].join("\n"),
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
export * from "./terminalLinks";
export type Workbench = ReturnType<typeof useWorkbench>;
