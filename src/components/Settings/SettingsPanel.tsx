import { presets, themes, type Look } from "../../lib/appearance";
import { FolderSearch, RotateCcw } from "lucide-react";
import { api } from "../../lib/tauri";
import type { AppSettings, EditorMode } from "../../types";

interface SettingsPanelProps {
  look: Look;
  setLook: (look: Look) => void;
  settings: AppSettings;
  activeVaultDir: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenVaultInExplorer: () => void;
}

export function SettingsPanel({
  settings,
  look,
  setLook,
  activeVaultDir,
  onUpdateSettings,
  onOpenVaultInExplorer,
}: SettingsPanelProps) {
  const pickCustomVault = async () => {
    const picked = await api.pickFolder("Select Local Notes Vault Folder");
    if (picked) {
      await onUpdateSettings({ vaultPath: picked });
    }
  };

  return (
    <div className="panel-scroll">
      <div className="panel-container">
        <div className="panel-heading">
          <div>
            <h1>Settings</h1>
            <p>
              Theme, editor size, view and bookmarks sync with GitHub. Typography, shortcuts,
              terminals and jobs stay on this device.
            </p>
          </div>
        </div>

        <div className="aui-card">
          <div className="aui-card-header">
            <h2 className="aui-card-title">Appearance & Editor</h2>
          </div>

          <div className="preset">
            {presets.map(({ name, look: style, ...patch }) => (
              <button
                className="aui-btn"
                key={name}
                onClick={() => {
                  setLook(style);
                  void onUpdateSettings(patch);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="preset">
            <label>
              Editor font
              <select
                value={look.font}
                onChange={(e) => setLook({ ...look, font: e.target.value as Look["font"] })}
              >
                {["Default", "Mono", "Book", "System", "Modern"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Line height
              <select
                value={look.leading}
                onChange={(e) => setLook({ ...look, leading: +e.target.value })}
              >
                {[1.3, 1.45, 1.65, 1.72, 1.9, 2].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Reading width
              <select
                value={look.width}
                onChange={(e) => setLook({ ...look, width: +e.target.value })}
              >
                {[55, 64, 72, 74, 96, 120].map((v) => (
                  <option key={v} value={v}>
                    {v} ch
                  </option>
                ))}
              </select>
            </label>
            <label>
              Density
              <select
                value={look.density}
                onChange={(e) => setLook({ ...look, density: e.target.value as Look["density"] })}
              >
                <option value="normal">Normal</option>
                <option value="compact">Compact</option>
              </select>
            </label>
          </div>
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Theme</div>
              <div className="settings-row-desc">
                Choose a palette or cycle themes from the sidebar.
              </div>
            </div>
            <div className="segmented">
              {themes.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`segmented-btn ${settings.theme === t ? "is-active" : ""}`}
                  onClick={() => void onUpdateSettings({ theme: t })}
                >
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Default Editor View</div>
              <div className="settings-row-desc">
                Choose between raw Markdown, side-by-side Split, or Reading preview.
              </div>
            </div>
            <div className="segmented">
              {(["edit", "split", "preview"] as EditorMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`segmented-btn ${settings.editorMode === m ? "is-active" : ""}`}
                  onClick={() => void onUpdateSettings({ editorMode: m })}
                >
                  {m === "edit" ? "Edit" : m === "split" ? "Split" : "Read"}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Editor Font Size ({settings.fontSize}px)</div>
              <div className="settings-row-desc">
                Controls both Markdown writing and Reading preview text scale.
              </div>
            </div>
            <input
              type="range"
              min={12}
              max={20}
              value={settings.fontSize}
              onChange={(e) => void onUpdateSettings({ fontSize: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="aui-card">
          <div className="aui-card-header">
            <h2 className="aui-card-title">Workspace & OS Integration</h2>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Local Notes Vault Folder</div>
              <div
                className="settings-row-desc"
                style={{ fontFamily: "var(--aui-font-mono)", wordBreak: "break-all" }}
              >
                {activeVaultDir}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="aui-btn aui-btn-sm" onClick={onOpenVaultInExplorer}>
                Open
              </button>
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                onClick={() => void pickCustomVault()}
              >
                <FolderSearch size={13} />
                Change
              </button>
              {settings.vaultPath && (
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  title="Reset to default vault directory"
                  onClick={() => void onUpdateSettings({ vaultPath: null })}
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Default Code Editor Command</div>
              <div className="settings-row-desc">
                Used when opening OS folder bookmarks in your editor (e.g. <code>code</code>,{" "}
                <code>cursor</code>).
              </div>
            </div>
            <input
              className="aui-input"
              style={{ width: 150, fontFamily: "var(--aui-font-mono)" }}
              value={settings.defaultEditor}
              onChange={(e) => void onUpdateSettings({ defaultEditor: e.target.value })}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Minimize to System Tray on Close</div>
              <div className="settings-row-desc">
                Keeps Dev-RBox ready in the Windows taskbar tray for instant zero-latency reopen.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.minimizeToTray}
              className={`aui-switch ${settings.minimizeToTray ? "is-on" : ""}`}
              onClick={() =>
                void onUpdateSettings({
                  minimizeToTray: !settings.minimizeToTray,
                })
              }
            />
          </div>
        </div>

        <div className="aui-card">
          <div className="aui-card-header">
            <h2 className="aui-card-title">GitHub Sync Options</h2>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Auto-Sync on App Launch</div>
              <div className="settings-row-desc">
                Automatically pull latest notes and settings when Dev-RBox starts.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autoSyncOnStart}
              className={`aui-switch ${settings.autoSyncOnStart ? "is-on" : ""}`}
              onClick={() =>
                void onUpdateSettings({
                  autoSyncOnStart: !settings.autoSyncOnStart,
                })
              }
            />
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">GitHub OAuth App Client ID (Optional)</div>
              <div className="settings-row-desc">
                Enables 1-click browser Device Flow sign-in. Create a free GitHub OAuth App with
                Device Flow enabled and paste its public Client ID here.
              </div>
            </div>
            <input
              className="aui-input"
              style={{ width: 220, fontFamily: "var(--aui-font-mono)" }}
              placeholder="Ov23li..."
              value={settings.githubClientId}
              onChange={(e) => void onUpdateSettings({ githubClientId: e.target.value })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
