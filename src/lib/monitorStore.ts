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

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): MonitorSnapshot {
  return state;
}

async function tick(gen: number) {
  if (!pollingActive || gen !== pollGeneration) return;
  if (!document.hidden) {
    try {
      const sample = await invoke<MachineStats>("machine_stats");
      if (!pollingActive || gen !== pollGeneration) return;
      state = {
        ...state,
        samples: [...state.samples.slice(-(MAX_SAMPLES - 1)), sample],
        error: "",
      };
      emit();
    } catch (err) {
      if (!pollingActive || gen !== pollGeneration) return;
      state = { ...state, error: String(err) };
      emit();
    }
  }
  if (pollingActive && gen === pollGeneration) {
    timer = window.setTimeout(() => void tick(gen), 2000);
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
  if (!processPollingActive || gen !== processPollGeneration) return;
  let nextDelay = 2000;
  if (!document.hidden) {
    const snapshot = await fetchProcesses(false);
    if (!processPollingActive || gen !== processPollGeneration) return;
    if (snapshot?.warmingUp) {
      nextDelay = 600;
    }
  }
  if (processPollingActive && gen === processPollGeneration) {
    processTimer = window.setTimeout(() => void tickProcesses(gen), nextDelay);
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
  const jobs: Promise<unknown>[] = [
    invoke<MachineStats>("machine_stats")
      .then((sample) => {
        state = {
          ...state,
          samples: [...state.samples.slice(-(MAX_SAMPLES - 1)), sample],
          error: "",
        };
        emit();
      })
      .catch((err) => {
        state = { ...state, error: String(err) };
        emit();
      }),
    fetchProcesses(true),
  ];
  await Promise.all(jobs);
}

export function toggleMonitorPaused(pollingRequested: boolean) {
  state = { ...state, paused: !state.paused };
  emit();
  setMonitorPollingEnabled(pollingRequested);
  syncProcessPolling();
}

export function useMonitorSnapshot(): MonitorSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
