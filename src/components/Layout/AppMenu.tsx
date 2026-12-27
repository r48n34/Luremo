import { Check, Menu } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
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

function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key === "Tab") {
    event.currentTarget.hidePopover();
    return;
  }
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
  );
  const index = items.findIndex((item) => item === document.activeElement);
  const last = items.length - 1;
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = index === last ? 0 : index + 1;
      break;
    case "ArrowUp":
      next = index <= 0 ? last : index - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    default:
      return;
  }
  event.preventDefault();
  items[next]?.focus();
}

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
            <span className="top-bar-mark" aria-hidden="true">
              LR
            </span>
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
            </>
          )}
        </div>
      )}
    </>
  );
}
