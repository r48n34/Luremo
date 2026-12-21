import { useState } from "react";
import { presets, themes, type Look } from "../../lib/appearance";
import {
  AI_PROVIDERS,
  defaultRibbonMenu,
  HOME_TARGETS,
  moveRibbonItem,
  reorderRibbonMenu,
  RIBBON_ITEMS,
  toggleRibbonItem,
  type AiProviderId,
  type HomeTarget,
  type RibbonItemId,
  type RibbonMenuItem,
  type TopBarConfig,
} from "../../lib/preferences";
import { ArrowDown, ArrowUp, FolderSearch, GripVertical, RotateCcw } from "lucide-react";
import { api } from "../../lib/tauri";
import {
  CLOSE_BEHAVIOR_OPTIONS,
  combineSyncInterval,
  formatSyncInterval,
  resolveCloseBehavior,
  resolveSyncStrategy,
  splitSyncInterval,
  SYNC_STRATEGY_OPTIONS,
  type SyncIntervalUnit,
} from "../../lib/settingsSync";
import type { AppSettings, EditorMode } from "../../types";

const RIBBON_META = new Map(RIBBON_ITEMS.map((item) => [item.id, item]));

interface SettingsPanelProps {
  look: Look;
  setLook: (look: Look) => void;
  settings: AppSettings;
  ribbonMenu: RibbonMenuItem[];
  onChangeRibbonMenu: (next: RibbonMenuItem[]) => void;
  homeTarget: HomeTarget;
  onChangeHomeTarget: (next: HomeTarget) => void;
  topBarConfig: TopBarConfig;
  onUpdateTopBarConfig: (patch: Partial<TopBarConfig>) => void;
  activeVaultDir: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenVaultInExplorer: () => void;
}

export function SettingsPanel({
  settings,
  look,
  setLook,
  ribbonMenu,
  onChangeRibbonMenu,
  homeTarget,
  onChangeHomeTarget,
  topBarConfig,
  onUpdateTopBarConfig,
  activeVaultDir,
  onUpdateSettings,
  onOpenVaultInExplorer,
}: SettingsPanelProps) {
  const [draggingId, setDraggingId] = useState<RibbonItemId | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: RibbonItemId;
    position: "before" | "after";
  } | null>(null);

  const defaults = defaultRibbonMenu();
  const isDefaultMenu = ribbonMenu.every(
    (item, idx) => item.id === defaults[idx]?.id && item.visible === defaults[idx]?.visible,
  );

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
              Theme, editor size, view and bookmarks sync with GitHub. Typography, left menu layout,
              monitor items, terminals and jobs stay on this device.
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
            <div>
              <h2 className="aui-card-title">Top Toolbar</h2>
              <p className="aui-card-desc">
                Configure the top-left home button and the top-right AI usage token readout around
                the search bar.
              </p>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Show Home Button (Top Left)</div>
              <div className="settings-row-desc">
                Display the Dev-RBox home button in the top-left corner of the toolbar.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={topBarConfig.showHomeButton}
              aria-label="Show top-left home button"
              className={`aui-switch ${topBarConfig.showHomeButton ? "is-on" : ""}`}
              onClick={() =>
                onUpdateTopBarConfig({ showHomeButton: !topBarConfig.showHomeButton })
              }
            />
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Top-Left Home Button Target</div>
              <div className="settings-row-desc">
                Select which page opens when you click the Dev-RBox button in the top-left corner.
              </div>
            </div>
            <select
              className="aui-input"
              aria-label="Top-left home button target"
              style={{ width: 200 }}
              disabled={!topBarConfig.showHomeButton}
              value={homeTarget}
              onChange={(e) => onChangeHomeTarget(e.target.value as HomeTarget)}
            >
              {HOME_TARGETS.map((target) => (
                <option key={target.id} value={target.id}>
                  {target.label}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Show AI Usage (Top Right)</div>
              <div className="settings-row-desc">
                Display a compact token or quota summary chip in the top-right corner of the
                toolbar. Click refresh there or Check in AI usage to update.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={topBarConfig.showAiUsage}
              aria-label="Show AI usage in top toolbar"
              className={`aui-switch ${topBarConfig.showAiUsage ? "is-on" : ""}`}
              onClick={() => onUpdateTopBarConfig({ showAiUsage: !topBarConfig.showAiUsage })}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">AI Usage Provider</div>
              <div className="settings-row-desc">
                Choose which CLI or API provider is shown in the top-right toolbar readout.
              </div>
            </div>
            <select
              className="aui-input"
              aria-label="Top-right AI usage provider"
              style={{ width: 200 }}
              disabled={!topBarConfig.showAiUsage}
              value={topBarConfig.aiUsageProvider}
              onChange={(e) =>
                onUpdateTopBarConfig({ aiUsageProvider: e.target.value as AiProviderId })
              }
            >
              {AI_PROVIDERS.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label} ({provider.cli ? "CLI" : "API"})
                </option>
              ))}
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title">Show AI Refresh Button</div>
              <div className="settings-row-desc">
                Keep a one-click refresh button beside the top-right AI usage readout.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={topBarConfig.showAiRefreshButton}
              aria-label="Show AI usage refresh button"
              disabled={!topBarConfig.showAiUsage}
              className={`aui-switch ${topBarConfig.showAiRefreshButton ? "is-on" : ""}`}
              onClick={() =>
                onUpdateTopBarConfig({
                  showAiRefreshButton: !topBarConfig.showAiRefreshButton,
                })
              }
            />
          </div>
        </div>

        <div className="aui-card">
          <div className="aui-card-header">
            <div>
              <h2 className="aui-card-title">Left Menu</h2>
              <p className="aui-card-desc">
                Drag items to reorder them or toggle visibility. Hidden items stay reachable from
                the top search bar (Ctrl+K). Theme and Settings remain pinned at the bottom.
              </p>
            </div>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={isDefaultMenu}
              onClick={() => onChangeRibbonMenu(defaultRibbonMenu())}
            >
              <RotateCcw size={13} />
              Reset
            </button>
          </div>

          <div className="ribbon-config-list" role="list" aria-label="Left menu items">
            {ribbonMenu.map((item, idx) => {
              const meta = RIBBON_META.get(item.id);
              if (!meta) return null;
              const Icon = meta.icon;
              const isDragging = draggingId === item.id;
              const dropPos =
                dropTarget?.id === item.id && draggingId !== item.id ? dropTarget.position : null;

              return (
                <div
                  key={item.id}
                  role="listitem"
                  draggable
                  className={`ribbon-config-row ${isDragging ? "is-dragging" : ""} ${item.visible ? "" : "is-hidden"} ${dropPos ? `is-drop-${dropPos}` : ""}`}
                  onDragStart={(e) => {
                    setDraggingId(item.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (!draggingId || draggingId === item.id) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                    if (dropTarget?.id !== item.id || dropTarget.position !== position) {
                      setDropTarget({ id: item.id, position });
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropTarget((prev) => (prev?.id === item.id ? null : prev));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const rawId = draggingId ?? (e.dataTransfer.getData("text/plain") as RibbonItemId);
                    const position = dropTarget?.id === item.id ? dropTarget.position : "before";
                    if (rawId && RIBBON_META.has(rawId)) {
                      onChangeRibbonMenu(reorderRibbonMenu(ribbonMenu, rawId, item.id, position));
                    }
                    setDraggingId(null);
                    setDropTarget(null);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDropTarget(null);
                  }}
                >
                  <span className="drag-handle" title="Drag to reorder" aria-hidden="true">
                    <GripVertical size={15} />
                  </span>
                  <span className="ribbon-config-icon" aria-hidden="true">
                    <Icon size={15} strokeWidth={1.75} />
                  </span>
                  <div className="settings-row-info">
                    <div className="settings-row-title">{meta.label}</div>
                    <div className="settings-row-desc">{meta.description}</div>
                  </div>
                  <div className="ribbon-config-actions">
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title={`Move ${meta.label} up`}
                      aria-label={`Move ${meta.label} up`}
                      disabled={idx === 0}
                      onClick={() => onChangeRibbonMenu(moveRibbonItem(ribbonMenu, item.id, -1))}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title={`Move ${meta.label} down`}
                      aria-label={`Move ${meta.label} down`}
                      disabled={idx === ribbonMenu.length - 1}
                      onClick={() => onChangeRibbonMenu(moveRibbonItem(ribbonMenu, item.id, 1))}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.visible}
                      aria-label={`Show ${meta.label} in left menu`}
                      className={`aui-switch ${item.visible ? "is-on" : ""}`}
                      onClick={() => onChangeRibbonMenu(toggleRibbonItem(ribbonMenu, item.id))}
                    />
                  </div>
                </div>
              );
            })}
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
              <div className="settings-row-title">When Closing the App</div>
              <div className="settings-row-desc">
                {
                  CLOSE_BEHAVIOR_OPTIONS.find(
                    (opt) => opt.id === resolveCloseBehavior(settings),
                  )?.description
                }
              </div>
            </div>
            <div className="segmented" role="group" aria-label="Close behavior">
              {CLOSE_BEHAVIOR_OPTIONS.map((opt) => {
                const active = resolveCloseBehavior(settings) === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`segmented-btn ${active ? "is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() =>
                      void onUpdateSettings({
                        closeBehavior: opt.id,
                        minimizeToTray: opt.id === "tray",
                      })
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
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

          {(() => {
            const interval = splitSyncInterval(settings.autoSyncIntervalSecs);
            const strategy = resolveSyncStrategy(settings);
            const activeStrategy = SYNC_STRATEGY_OPTIONS.find((opt) => opt.id === strategy);
            return (
              <>
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Scheduled Auto-Sync</div>
                    <div className="settings-row-desc">
                      Allow Dev-RBox to sync with your GitHub repository every X interval ({formatSyncInterval(settings.autoSyncIntervalSecs)}).
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={interval.enabled}
                    aria-label="Enable scheduled GitHub sync"
                    className={`aui-switch ${interval.enabled ? "is-on" : ""}`}
                    onClick={() =>
                      void onUpdateSettings({
                        autoSyncIntervalSecs: combineSyncInterval(
                          !interval.enabled,
                          interval.value,
                          interval.unit,
                        ),
                      })
                    }
                  />
                </div>

                {interval.enabled && (
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <div className="settings-row-title">Sync Interval</div>
                      <div className="settings-row-desc">
                        Choose between minutes (1–1440) or hours (1–24) while the app is open.
                      </div>
                    </div>
                    <div className="sync-interval-controls">
                      <input
                        type="number"
                        className="aui-input sync-interval-input"
                        aria-label="Sync interval value"
                        min={1}
                        max={interval.unit === "hours" ? 24 : 1440}
                        value={interval.value}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          void onUpdateSettings({
                            autoSyncIntervalSecs: combineSyncInterval(
                              true,
                              nextVal,
                              interval.unit,
                            ),
                          });
                        }}
                      />
                      <select
                        className="aui-input sync-interval-unit"
                        aria-label="Sync interval unit"
                        value={interval.unit}
                        onChange={(e) => {
                          const unit = e.target.value as SyncIntervalUnit;
                          const adjusted =
                            unit === "hours" ? Math.min(24, Math.max(1, Math.round(interval.value / 60) || 1)) : interval.value * 60;
                          void onUpdateSettings({
                            autoSyncIntervalSecs: combineSyncInterval(true, adjusted, unit),
                          });
                        }}
                      >
                        <option value="minutes">Minutes</option>
                        <option value="hours">Hours</option>
                      </select>
                    </div>
                  </div>
                )}

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Version Conflict Strategy</div>
                    <div className="settings-row-desc">
                      {activeStrategy?.description}
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Sync conflict strategy">
                    {SYNC_STRATEGY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`segmented-btn ${strategy === opt.id ? "is-active" : ""}`}
                        onClick={() => void onUpdateSettings({ syncConflictStrategy: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            );
          })()}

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
