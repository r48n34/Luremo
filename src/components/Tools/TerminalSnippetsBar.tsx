import { useState } from "react";
import { Play, Plus, TextCursorInput, Trash2, X } from "lucide-react";
import { snippetsForRoot, type TerminalSnippet } from "../../lib/terminalSnippets";
import { pathBaseName, rootKey } from "../../lib/workbench";

interface TerminalSnippetsBarProps {
  root: string;
  snippets: TerminalSnippet[];
  onChangeSnippets: (
    updater: TerminalSnippet[] | ((prev: TerminalSnippet[]) => TerminalSnippet[]),
  ) => void;
  canExecute: boolean;
  onExecute: (command: string, autoRun: boolean) => void;
  onClose: () => void;
}

export function TerminalSnippetsBar({
  root,
  snippets,
  onChangeSnippets,
  canExecute,
  onExecute,
  onClose,
}: TerminalSnippetsBarProps) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [command, setCommand] = useState("");
  const [scope, setScope] = useState<"global" | "project">(root ? "project" : "global");
  const [autoRun, setAutoRun] = useState(false);

  const visible = snippetsForRoot(snippets, root);
  const rk = root ? rootKey(root) : "";

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    const cleanCmd = command.trim();
    if (!cleanLabel || !cleanCmd) return;
    const entry: TerminalSnippet = {
      id: crypto.randomUUID(),
      label: cleanLabel,
      command: cleanCmd,
      scopeRootKey: scope === "project" && rk ? rk : "",
      autoRun,
    };
    onChangeSnippets((prev) => [entry, ...prev]);
    setLabel("");
    setCommand("");
    setAdding(false);
  };

  return (
    <div className="term-snippets-popover" role="dialog" aria-label="Terminal command snippets">
      <div className="term-snippets-head">
        <strong>Snippets</strong>
        <small>Local only — never synced</small>
        <div className="term-snippets-head-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title={adding ? "Cancel" : "Add snippet"}
            aria-label={adding ? "Cancel new snippet" : "Add snippet"}
            onClick={() => setAdding((v) => !v)}
          >
            {adding ? <X size={13} /> : <Plus size={13} />}
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Close snippets"
            aria-label="Close snippets"
            onClick={onClose}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {adding && (
        <form className="term-snippets-form" onSubmit={handleAdd}>
          <input
            className="aui-input"
            placeholder="Label (e.g. Run unit tests)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            required
          />
          <input
            className="aui-input term-mono-input"
            spellCheck={false}
            placeholder="Command (e.g. bun test tests)"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            required
          />
          <div className="term-snippets-form-row">
            <select
              className="aui-input"
              value={scope}
              onChange={(e) => setScope(e.target.value as "global" | "project")}
              aria-label="Snippet scope"
            >
              <option value="global">Global</option>
              {root && <option value="project">Only {pathBaseName(root)}</option>}
            </select>
            <label className="term-snippets-check">
              <input
                type="checkbox"
                checked={autoRun}
                onChange={(e) => setAutoRun(e.target.checked)}
              />
              Auto-run
            </label>
            <button
              type="submit"
              className="aui-btn aui-btn-primary aui-btn-sm"
              disabled={!label.trim() || !command.trim()}
            >
              Save
            </button>
          </div>
        </form>
      )}

      {!canExecute && (
        <div className="term-snippets-empty">Select a running pane to use snippets.</div>
      )}
      <div className="term-snippets-list">
        {visible.length === 0 ? (
          <div className="term-snippets-empty">No snippets yet. Add one above.</div>
        ) : (
          visible.map((s) => (
            <div className="term-snippet-row" key={s.id}>
              <button
                type="button"
                disabled={!canExecute}
                className="term-snippet-main"
                title={s.autoRun ? `Run: ${s.command}` : `Paste: ${s.command}`}
                onClick={() => {
                  onExecute(s.command, s.autoRun);
                  onClose();
                }}
              >
                <span className="term-snippet-label">
                  {s.label}
                  {s.scopeRootKey && <span className="term-badge term-snippet-scope">project</span>}
                </span>
                <code className="term-snippet-cmd">{s.command}</code>
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                disabled={!canExecute}
                title="Paste without running"
                aria-label={`Paste ${s.label}`}
                onClick={() => {
                  onExecute(s.command, false);
                  onClose();
                }}
              >
                <TextCursorInput size={12} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                disabled={!canExecute}
                title="Run now"
                aria-label={`Run ${s.label}`}
                onClick={() => {
                  onExecute(s.command, true);
                  onClose();
                }}
              >
                <Play size={12} />
              </button>
              <button
                type="button"
                className="aui-icon-btn danger"
                title="Delete snippet"
                aria-label={`Delete ${s.label}`}
                onClick={() => onChangeSnippets((prev) => prev.filter((x) => x.id !== s.id))}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
