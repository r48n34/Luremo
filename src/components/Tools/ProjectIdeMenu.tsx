import { ChevronDown, Code2, Settings } from "lucide-react";
import { useId, useRef } from "react";
import { handleMenuKey } from "../../lib/contextMenu";
import { configuredIdes, type IdeEntry } from "../../lib/ides";
import { computeContextMenuPosition } from "../../lib/textFormat";

interface Props {
  ides: IdeEntry[];
  onOpen: (ide: IdeEntry) => void;
  onSettings: () => void;
}

export function ProjectIdeMenu({ ides, onOpen, onSettings }: Props) {
  const editors = configuredIdes(ides);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const label = "Open file in IDE";

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="aui-btn aui-btn-sm pfv-ide-trigger"
        title={label}
        aria-haspopup="menu"
        popoverTarget={id}
      >
        <Code2 size={13} />
        <span>{editors[0]?.name.trim() || editors[0]?.command || "Open in IDE"}</span>
        <ChevronDown size={13} />
      </button>
      <div
        id={id}
        ref={menu}
        className="tree-menu app-menu pfv-ide-menu"
        popover="auto"
        role="menu"
        aria-label={label}
        onToggle={(event) => {
          if (event.newState !== "open" || !trigger.current) return;
          const panel = event.currentTarget;
          const rect = trigger.current.getBoundingClientRect();
          const { left, top } = computeContextMenuPosition(
            rect.right - panel.offsetWidth,
            rect.bottom + 4,
            panel.offsetWidth,
            panel.offsetHeight,
            innerWidth,
            innerHeight,
          );
          panel.style.inset = `${top}px auto auto ${left}px`;
          panel.querySelector("button")?.focus();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          handleMenuKey(event);
        }}
      >
        {editors.map((ide) => (
          <button
            key={ide.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="tree-menu-item"
            title={ide.command}
            onClick={() => {
              menu.current?.hidePopover();
              onOpen(ide);
            }}
          >
            <Code2 size={14} />
            {ide.name.trim() || ide.command}
          </button>
        ))}
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="tree-menu-item"
          onClick={() => {
            menu.current?.hidePopover();
            onSettings();
          }}
        >
          <Settings size={14} />
          {editors.length ? "Manage IDEs…" : "Configure IDEs…"}
        </button>
      </div>
    </>
  );
}
