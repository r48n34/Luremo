import { Check, Menu } from "lucide-react";
import { useRef } from "react";
import appIcon from "../../../src-tauri/icons/128x128.png";
import { handleMenuKey } from "../../lib/contextMenu";
import { AI_USAGE_ENABLED } from "../../lib/featureFlags";
import { APP_MENU_PAGES, type TopBarConfig } from "../../lib/preferences";
import type { MainView } from "../../types";
import { SystemMenu, type SystemMenuProps } from "./SystemMenu";

export interface AppMenuProps {
  busy: boolean;
  mainView: MainView;
  config: TopBarConfig;
  onNavigate: (view: MainView) => void;
  onUpdateConfig: (patch: Partial<TopBarConfig>) => void;
}

const toolbarOptions = [
  { key: "showAiUsage", label: "Show AI usage" },
  { key: "showAiRefreshButton", label: "Show refresh button" },
] as const;

export function AppMenu({
  systemMenu,
  busy,
  mainView,
  config,
  onNavigate,
  onUpdateConfig,
}: AppMenuProps & { systemMenu?: SystemMenuProps }) {
  const panel = useRef<HTMLDivElement>(null);
  const menuId = systemMenu ? "brand-menu" : "app-menu";
  const label = systemMenu ? "System menu" : "App menu";
  const close = () => panel.current?.hidePopover();

  return (
    <>
      <button
        type="button"
        className={`aui-icon-btn app-menu-trigger${systemMenu ? " top-bar-brand" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        popoverTarget={menuId}
        disabled={busy}
      >
        {systemMenu ? (
          <>
            <img
              src={appIcon}
              alt=""
              width={22}
              height={22}
              className="top-bar-mark"
              aria-hidden="true"
              draggable={false}
            />
            <span className="top-bar-name">Luremo</span>
          </>
        ) : (
          <Menu size={17} aria-hidden />
        )}
      </button>
      {!busy && (
        <div
          ref={panel}
          id={menuId}
          popover="auto"
          role="menu"
          aria-label={label}
          className="tree-menu app-menu"
          onToggle={(event) => {
            if (event.newState === "open") event.currentTarget.querySelector("button")?.focus();
          }}
          onKeyDown={handleMenuKey}
          onBlur={(event) => {
            const { currentTarget, relatedTarget } = event;
            // The trigger's native popover action handles a second click.
            if (
              relatedTarget &&
              relatedTarget !== currentTarget.previousElementSibling &&
              !currentTarget.contains(relatedTarget)
            ) {
              currentTarget.hidePopover();
            }
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {systemMenu ? (
            <SystemMenu {...systemMenu} onClose={close} />
          ) : (
            <>
              <div role="group" aria-label="Pages">
                {APP_MENU_PAGES.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className="tree-menu-item"
                    role="menuitem"
                    tabIndex={-1}
                    aria-current={id === mainView ? "page" : undefined}
                    onClick={() => {
                      close();
                      onNavigate(id);
                    }}
                  >
                    <Icon size={15} aria-hidden />
                    {label}
                    {id === mainView && <Check size={14} className="app-menu-check" aria-hidden />}
                  </button>
                ))}
              </div>
              {AI_USAGE_ENABLED && (
                <div role="group" aria-label="Toolbar">
                  <div className="app-menu-heading">Toolbar</div>
                  {toolbarOptions.map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      role="menuitemcheckbox"
                      className="tree-menu-item"
                      tabIndex={-1}
                      aria-checked={config[key]}
                      disabled={key === "showAiRefreshButton" && !config.showAiUsage}
                      onClick={() => onUpdateConfig({ [key]: !config[key] })}
                    >
                      {label}
                      <span className={`aui-switch ${config[key] ? "is-on" : ""}`} aria-hidden />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
