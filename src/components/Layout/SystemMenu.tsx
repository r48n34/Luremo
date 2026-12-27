import { Minus, Plus, ZoomIn } from "lucide-react";
import type { MenuAction } from "../../lib/contextMenu";
import { formatZoomPercent, MAX_ZOOM, MIN_ZOOM, type ZoomAction } from "../../lib/zoom";

type SystemAction = MenuAction & { disabled?: boolean };

export interface SystemMenuProps {
  files: SystemAction[];
  view: SystemAction[];
  application: SystemAction[];
  zoom: number;
  onZoom: (action: ZoomAction) => void;
}

export function SystemMenu({
  files,
  view,
  application,
  zoom,
  onZoom,
  onClose,
}: SystemMenuProps & { onClose: () => void }) {
  const renderAction = ({ label, icon: Icon, shortcut, disabled, run }: SystemAction) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      className="tree-menu-item"
      tabIndex={-1}
      disabled={disabled}
      onClick={() => {
        onClose();
        void run();
      }}
    >
      <Icon size={15} aria-hidden />
      {label}
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  );

  return (
    <>
      <div role="group" aria-label="Files">
        <div className="app-menu-heading">Files</div>
        {files.map(renderAction)}
      </div>
      <div role="group" aria-label="View">
        <div className="app-menu-heading">View</div>
        <div className="system-menu-zoom">
          <ZoomIn size={15} aria-hidden />
          Zoom
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-label="Zoom out"
            title="Zoom out (Ctrl+-)"
            aria-disabled={zoom <= MIN_ZOOM}
            onClick={() => zoom > MIN_ZOOM && onZoom("out")}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-label={`Reset zoom (currently ${formatZoomPercent(zoom)})`}
            title="Reset zoom (Ctrl+0)"
            onClick={() => onZoom("reset")}
          >
            {formatZoomPercent(zoom)}
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-label="Zoom in"
            title="Zoom in (Ctrl++)"
            aria-disabled={zoom >= MAX_ZOOM}
            onClick={() => zoom < MAX_ZOOM && onZoom("in")}
          >
            <Plus size={14} />
          </button>
        </div>
        {view.map(renderAction)}
      </div>
      <div role="group" aria-label="Application">
        <div className="app-menu-heading">Application</div>
        {application.map(renderAction)}
      </div>
    </>
  );
}
