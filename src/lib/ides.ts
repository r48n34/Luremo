import { useCallback } from "react";
import { useLocal } from "./workbench";

export interface IdeEntry {
  id: string;
  name: string;
  command: string;
  args?: string;
}

export interface DetectedIde {
  name: string;
  command: string;
}

export function configuredIdes(entries: readonly IdeEntry[]) {
  return entries.filter((ide) => ide.command.trim().length > 0);
}

export function moveIde(entries: IdeEntry[], from: number, to: number): IdeEntry[] {
  if (from === to || !entries[from] || !entries[to]) return entries;
  const next = [...entries];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

function commandKey(raw: string): string {
  return raw
    .trim()
    .replace(/[\\/]+/g, "\\")
    .toLowerCase();
}

export function normalizeIdeEntries(raw: unknown): IdeEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: IdeEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Partial<IdeEntry>;
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: typeof entry.name === "string" ? entry.name : "",
      command: typeof entry.command === "string" ? entry.command : "",
      ...(typeof entry.args === "string" && entry.args.trim() ? { args: entry.args } : {}),
    });
  }
  return out;
}

export function mergeDetectedIdes(
  existing: readonly IdeEntry[],
  detected: readonly DetectedIde[],
  makeId: () => string = () => crypto.randomUUID(),
): { entries: IdeEntry[]; addedCount: number } {
  const seenCommands = new Set(existing.map((e) => commandKey(e.command)).filter(Boolean));
  const seenNames = new Set(existing.map((e) => e.name.trim().toLowerCase()).filter(Boolean));
  const next = [...existing];
  let addedCount = 0;

  for (const item of detected) {
    const name = item.name.trim();
    const command = item.command.trim();
    if (!name || !command) continue;
    const cKey = commandKey(command);
    const nKey = name.toLowerCase();
    if (seenCommands.has(cKey) || seenNames.has(nKey)) continue;
    seenCommands.add(cKey);
    seenNames.add(nKey);
    next.push({ id: makeId(), name, command });
    addedCount += 1;
  }

  return { entries: next, addedCount };
}

export function splitIdeArgs(raw?: string): string[] {
  const input = (raw ?? "").trim();
  if (!input) return [];
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

export function useIdeEntries() {
  const [raw, setRaw] = useLocal<IdeEntry[]>("ideEntries", []);
  const ides = normalizeIdeEntries(raw);
  const setIdes = useCallback(
    (updater: IdeEntry[] | ((prev: IdeEntry[]) => IdeEntry[])) => {
      setRaw((prev) => {
        const normalized = normalizeIdeEntries(prev);
        return typeof updater === "function" ? updater(normalized) : updater;
      });
    },
    [setRaw],
  );
  return { ides, setIdes };
}
