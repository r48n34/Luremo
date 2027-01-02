import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { MachineStats, ProcessSnapshot } from "./preferences";

export interface MonitorSnapshot {
  samples: MachineStats[];
  error: string;
  paused: boolean;
  processes: ProcessSnapshot | null;
  processError: string;
  processRefreshing: boolean;
}

const MAX_SAMPLES = 40;
let state: MonitorSnapshot = {
  samples: [],
  error: "",
  paused: false,
  processes: null,
  processError: "",
  processRefreshing: false,
};
let timer: number | undefined;
let pollingActive = false;
let pollGeneration = 0;

let processTimer: number | undefined;
let processPollingRequested = false;
let processPollingActive = false;
let processPollGeneration = 0;
let processRequestSeq = 0;

const listeners = new Set<() => void>();
const statsListeners = new Set<() => void>();

let statsSnapshot = {
  samples: state.samples,
  error: state.error,
  paused: state.paused,
};

function emit(statsChanged = false) {
  if (statsChanged) {
    statsSnapshot = {
      samples: state.samples,
      error: state.error,
      paused: state.paused,
    };
    for (const listener of statsListeners) listener();
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function subscribeStats(listener: () => void) {
  statsListeners.add(listener);
  return () => statsListeners.delete(listener);
}

function getSnapshot(): MonitorSnapshot {
  return state;
}

function getStatsSnapshot() {
  return statsSnapshot;
}

function handleVisibilityChange() {
  if (document.hidden) {
    window.clearTimeout(timer);
    timer = undefined;
    window.clearTimeout(processTimer);
    processTimer = undefined;
    return;
  }
  if (pollingActive && timer === undefined) {
    void tick(pollGeneration);
  }
  if (processPollingActive && processTimer === undefined) {
    void tickProcesses(processPollGeneration);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", handleVisibilityChange);
}

async function tick(gen: number) {
  if (!pollingActive || gen !== pollGeneration || document.hidden) {
    timer = undefined;
    return;
  }
  try {
    const sample = await invoke<MachineStats>("machine_stats");
    if (!pollingActive || gen !== pollGeneration) return;
    state = {
      ...state,
      samples: [...state.samples.slice(-(MAX_SAMPLES - 1)), sample],
      error: "",
    };
    emit(true);
  } catch (err) {
    if (!pollingActive || gen !== pollGeneration) return;
    state = { ...state, error: String(err) };
    emit(true);
  }
  if (pollingActive && gen === pollGeneration && !document.hidden) {
    timer = window.setTimeout(() => void tick(gen), 2000);
  } else {
    timer = undefined;
  }
}

async function fetchProcesses(force: boolean): Promise<ProcessSnapshot | null> {
  const seq = ++processRequestSeq;
  state = { ...state, processRefreshing: true };
  emit();
  try {
    const processes = await invoke<ProcessSnapshot>("machine_processes", { force });
    if (seq !== processRequestSeq) return null;
    state = {
      ...state,
      processes,
      processError: "",
      processRefreshing: false,
    };
    emit();
    return processes;
  } catch (err) {
    if (seq !== processRequestSeq) return null;
    state = {
      ...state,
      processError: String(err),
      processRefreshing: false,
    };
    emit();
    return null;
  }
}

async function tickProcesses(gen: number) {
  if (!processPollingActive || gen !== processPollGeneration || document.hidden) {
    processTimer = undefined;
    return;
  }
  let nextDelay = 2000;
  const snapshot = await fetchProcesses(false);
  if (!processPollingActive || gen !== processPollGeneration) return;
  if (snapshot?.warmingUp) {
    nextDelay = 600;
  }
  if (processPollingActive && gen === processPollGeneration && !document.hidden) {
    processTimer = window.setTimeout(() => void tickProcesses(gen), nextDelay);
  } else {
    processTimer = undefined;
  }
}

function syncProcessPolling() {
  const shouldPoll = processPollingRequested && !state.paused;
  if (shouldPoll === processPollingActive) return;
  processPollingActive = shouldPoll;
  processPollGeneration += 1;
  window.clearTimeout(processTimer);
  processTimer = undefined;
  if (processPollingActive) {
    void tickProcesses(processPollGeneration);
  }
}

export function setMonitorPollingEnabled(enabled: boolean) {
  const shouldPoll = enabled && !state.paused;
  if (shouldPoll === pollingActive) return;
  pollingActive = shouldPoll;
  pollGeneration += 1;
  window.clearTimeout(timer);
  timer = undefined;
  if (pollingActive) {
    void tick(pollGeneration);
  }
}

export function setProcessPollingEnabled(enabled: boolean) {
  processPollingRequested = enabled;
  syncProcessPolling();
}

export async function refreshMonitorNow() {
  if (pollingActive) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  const jobs: Promise<unknown>[] = [
    invoke<MachineStats>("machine_stats")
      .then((sample) => {
        state = {
          ...state,
          samples: [...state.samples.slice(-(MAX_SAMPLES - 1)), sample],
          error: "",
        };
        emit(true);
      })
      .catch((err) => {
        state = { ...state, error: String(err) };
        emit(true);
      }),
    fetchProcesses(true),
  ];
  await Promise.all(jobs);
  if (pollingActive && !document.hidden && timer === undefined) {
    const gen = pollGeneration;
    timer = window.setTimeout(() => void tick(gen), 2000);
  }
}

export function toggleMonitorPaused(pollingRequested: boolean) {
  state = { ...state, paused: !state.paused };
  emit(true);
  setMonitorPollingEnabled(pollingRequested);
  syncProcessPolling();
}

export function useMonitorSnapshot(): MonitorSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useMonitorStats() {
  return useSyncExternalStore(subscribeStats, getStatsSnapshot, getStatsSnapshot);
}
