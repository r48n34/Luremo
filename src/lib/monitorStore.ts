import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { MachineStats } from "./preferences";

export interface MonitorSnapshot {
  samples: MachineStats[];
  error: string;
  paused: boolean;
}

const MAX_SAMPLES = 40;
let state: MonitorSnapshot = { samples: [], error: "", paused: false };
let timer: number | undefined;
let pollingActive = false;
let pollGeneration = 0;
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

export function toggleMonitorPaused(pollingRequested: boolean) {
  state = { ...state, paused: !state.paused };
  emit();
  setMonitorPollingEnabled(pollingRequested);
}

export function useMonitorSnapshot(): MonitorSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
