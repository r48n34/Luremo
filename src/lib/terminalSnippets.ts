import { useMemo } from "react";
import { rootKey, sanitizeTypeCommand, useLocal } from "./workbench";

export function snippetInput(command: string, autoRun: boolean): string {
  return autoRun ? command + "\r" : sanitizeTypeCommand(command);
}

export interface TerminalSnippet {
  id: string;
  label: string;
  command: string;
  /** Empty string means global snippet; otherwise rootKey(projectRoot). */
  scopeRootKey: string;
  autoRun: boolean;
}

const DEFAULT_SNIPPETS: TerminalSnippet[] = [
  {
    id: "builtin-git-status",
    label: "Git status (short)",
    command: "git status -sb",
    scopeRootKey: "",
    autoRun: true,
  },
  {
    id: "builtin-git-diff-stat",
    label: "Git diff summary",
    command: "git diff --stat",
    scopeRootKey: "",
    autoRun: true,
  },
  {
    id: "builtin-git-log",
    label: "Recent commits",
    command: "git log -n 10 --oneline",
    scopeRootKey: "",
    autoRun: true,
  },
];

export function normalizeSnippets(raw: unknown): TerminalSnippet[] {
  if (!Array.isArray(raw)) return [...DEFAULT_SNIPPETS];
  const out: TerminalSnippet[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = item as Partial<TerminalSnippet>;
    if (typeof s.id !== "string" || !s.id || seen.has(s.id)) continue;
    if (typeof s.label !== "string" || !s.label.trim()) continue;
    if (typeof s.command !== "string" || !s.command.trim()) continue;
    seen.add(s.id);
    out.push({
      id: s.id,
      label: s.label.trim(),
      command: s.command.replace(/\r\n/g, "\n").trim(),
      scopeRootKey: typeof s.scopeRootKey === "string" ? s.scopeRootKey : "",
      autoRun: s.autoRun === true,
    });
  }
  return out;
}

export function snippetsForRoot(
  snippets: readonly TerminalSnippet[],
  root: string,
): TerminalSnippet[] {
  const rk = root ? rootKey(root) : "";
  return snippets.filter((s) => !s.scopeRootKey || (rk && s.scopeRootKey === rk));
}

export function useTerminalSnippets() {
  const [raw, setRaw] = useLocal<TerminalSnippet[]>("terminalSnippets", DEFAULT_SNIPPETS);
  const snippets = useMemo(() => normalizeSnippets(raw), [raw]);
  const setSnippets = (
    updater: TerminalSnippet[] | ((prev: TerminalSnippet[]) => TerminalSnippet[]),
  ) => {
    setRaw((prev) => {
      const normalized = normalizeSnippets(prev);
      return normalizeSnippets(typeof updater === "function" ? updater(normalized) : updater);
    });
  };
  return { snippets, setSnippets };
}
