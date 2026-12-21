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

async function tick() {
  if (!pollingActive) return;
  if (!document.hidden) {
    try {
      const sample = await invoke<MachineStats>("machine_stats");
      if (!pollingActive) return;
      state = {
        ...state,
        samples: [...state.samples.slice(-(MAX_SAMPLES - 1)), sample],
        error: "",
      };
      emit();
    } catch (err) {
      if (!pollingActive) return;
      state = { ...state, error: String(err) };
      emit();
    }
  }
  if (pollingActive) {
    timer = window.setTimeout(() => void tick(), 2000);
  }
}

export function setMonitorPollingEnabled(enabled: boolean) {
  const shouldPoll = enabled && !state.paused;
  if (shouldPoll === pollingActive) return;
  pollingActive = shouldPoll;
  window.clearTimeout(timer);
  timer = undefined;
  if (pollingActive) {
    void tick();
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
