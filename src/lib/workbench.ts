import { useState, useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppWindow, SquareTerminal, Activity, Clock3, Gauge } from "lucide-react";

export const tools = [
  { id: "apps", name: "Applications", icon: AppWindow },
  { id: "terminal", name: "Terminals", icon: SquareTerminal },
  { id: "jobs", name: "Scheduled jobs", icon: Clock3 },
  { id: "usage", name: "AI usage", icon: Gauge },
  { id: "monitor", name: "System monitor", icon: Activity },
] as const;
export type Tool = (typeof tools)[number]["id"];
export type Shortcut = { id: string; name: string; path: string };
export type Pane = { name: string; cwd: string; shell: string; command: string };
export type Profile = { id: string; name: string; split: boolean; panes: Pane[] };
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
export type Session = Profile & { jobId?: string; ended?: boolean };
export function blankPane(cwd = ""): Pane {
  return {
    cwd,
    name: "Shell",
    shell: navigator.userAgent.includes("Windows") ? "powershell" : "bash",
    command: "",
  };
}
export function nextRun(job: Job, now: number) {
  if (job.mode === "once") return null;
  if (job.mode === "interval") {
    const step = Math.max(1, job.minutes) * 60000;
    return job.next + (1 + Math.floor((now - job.next) / step)) * step;
  }
  const next = new Date(now);
  const start = new Date(job.next);
  next.setHours(start.getHours(), start.getMinutes(), 0, 0);
  if (+next <= now) next.setDate(next.getDate() + 1);
  return +next;
}

export function useLocal<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem("rbox." + key) ?? "null") ?? initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    localStorage.setItem("rbox." + key, JSON.stringify(value));
  }, [key, value]);
  return [value, set] as const;
}
export function useWorkbench(
  select: (tool: Tool) => void,
  notify: (kind: "error" | "info" | "success", text: string) => void,
) {
  const [apps, setApps] = useLocal<Shortcut[]>("apps", []);
  const [profiles, setProfiles] = useLocal<Profile[]>("profiles", []);
  const [jobs, setJobs] = useLocal<Job[]>("jobs", []);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [active, setActive] = useState("");
  const showOutput = (id: string) => {
    setActive(id);
    select("terminal");
  };
  const running = useRef(new Set<string>());
  const launch = useCallback(
    (app: Shortcut) =>
      invoke("launch_app", { path: app.path }).catch((e) => notify("error", String(e))),
    [notify],
  );
  const start = useCallback(
    (profile: Profile, jobId?: string) => {
      const id = crypto.randomUUID();
      setSessions((prev) => [
        ...prev.filter((s) => !jobId || s.jobId !== jobId),
        { ...profile, id, jobId },
      ]);
      if (!jobId) {
        setActive(id);
        select("terminal");
      }
      return id;
    },
    [select],
  );
  const run = useCallback(
    (job: Job) => {
      if (running.current.has(job.id)) {
        notify("info", job.name + " is still running");
        return;
      }
      running.current.add(job.id);
      const id = start({ id: job.id, name: job.name, panes: [job.pane], split: false }, job.id);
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
    const due = jobs.reduce<Job | undefined>(
      (first, job) => (job.enabled && (!first || job.next < first.next) ? job : first),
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
          j.id === due.id ? { ...j, enabled: next !== null, next: next ?? j.next } : j,
        ),
      );
      run(due);
    };
    timer = window.setTimeout(check, Math.max(0, Math.min(due.next - Date.now(), 60000)));
    return () => window.clearTimeout(timer);
  }, [jobs, run, setJobs]);
  return {
    apps,
    setApps,
    launch,
    profiles,
    setProfiles,
    jobs,
    setJobs,
    run,
    start,
    sessions,
    setSessions,
    active,
    setActive,
    finish,
    showOutput,
  };
}
export type Workbench = ReturnType<typeof useWorkbench>;
