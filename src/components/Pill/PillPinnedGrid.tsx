import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FileText, Folder } from "lucide-react";
import { TermIcon } from "../Tools/ProfileMetaControls";
import { stripNoteExtension } from "../../lib/noteFormat";
import { pathBaseName, readPinnedProfiles, readPinnedRoots } from "../../lib/workbench";
import { useAppIcons } from "../../lib/appIcons";
import { getAppInitials, PINNED_APPS_KEY, readPinnedApps } from "../../lib/apps";
import { getBookmarkHost, getBookmarkInitials } from "../../lib/bookmarks";
import { PINNED_TOOLS_KEY, readPinnedTools } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import type { PillPanelBookmarkSummary } from "../../types";
import { AppTile } from "../Tools/AppTile";
import { renderToolIcon } from "../Tools/toolIcons";

function usePins<T>(key: string, read: () => T[]) {
  const [items, setItems] = useState(read);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setItems(read());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key, read]);
  return items;
}

interface Pin {
  id: string;
  name: string;
  title?: string;
  icon: ReactNode;
  open: () => void | Promise<void>;
}

function PinnedGrid({
  pins,
  label,
  isPreview,
}: {
  pins: Pin[];
  label: string;
  isPreview: boolean;
}) {
  const [error, setError] = useState("");
  const action = label === "Applications" ? "Launch" : "Open";
  if (!pins.length) {
    return (
      <p className="pill-sq-copy">
        {label === "Notes Vault"
          ? "Pin notes in the Notes Vault to access them here."
          : label === "Terminals"
            ? "Pin profiles or project folders in Terminals to access them here."
            : `Pin ${label === "Applications" ? "apps" : label.toLowerCase()} in ${label} to access them here.`}
      </p>
    );
  }
  return (
    <>
      <div className="pill-pins-grid" role="group" aria-label={`Pinned ${label.toLowerCase()}`}>
        {pins.map(({ id, name, title, icon, open }) => (
          <button
            key={id}
            type="button"
            className="pill-pin-tile"
            title={title ?? name}
            aria-label={`${action} ${name}`}
            disabled={isPreview}
            onClick={async () => {
              setError("");
              try {
                await open();
              } catch {
                setError(`Could not open ${name}.`);
              }
            }}
          >
            {icon}
            <span className="pill-pin-name">{name}</span>
          </button>
        ))}
      </div>
      {error && (
        <span className="pill-pin-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function PillAppsGrid({ isPreview }: { isPreview: boolean }) {
  const apps = usePins(PINNED_APPS_KEY, readPinnedApps);
  const icons = useAppIcons(apps.map((app) => app.path));
  const pins = apps.map(({ name, path }) => ({
    id: path,
    name,
    icon: <AppTile name={name} initials={getAppInitials(name)} icon={icons[path]} />,
    open: () => invoke<void>("launch_app", { path }),
  }));
  return <PinnedGrid pins={pins} label="Applications" isPreview={isPreview} />;
}

interface ShortcutProps {
  isPreview: boolean;
  onOpen: (view: string) => void;
}

export function PillNotesGrid({ paths, isPreview, onOpen }: ShortcutProps & { paths?: string[] }) {
  if (!paths) return <p className="pill-sq-copy">Loading notes…</p>;
  const pins = paths.map((path) => ({
    id: path,
    title: path,
    name: stripNoteExtension(pathBaseName(path)),
    icon: <FileText size={26} aria-hidden="true" />,
    open: () => onOpen(`note:${path}`),
  }));
  return <PinnedGrid pins={pins} label="Notes Vault" isPreview={isPreview} />;
}

export function PillTerminalGrid({ isPreview, onOpen }: ShortcutProps) {
  const profiles = usePins("rbox.profiles", readPinnedProfiles);
  const roots = usePins("rbox.terminalPinnedRoots", readPinnedRoots);
  const pins = [
    ...profiles.map(({ id, name, icon, color }) => ({
      id: `profile:${id}`,
      name,
      title: `Launch profile: ${name}`,
      icon: <TermIcon name={icon} color={color} size={26} />,
      open: () => onOpen(`profile:${id}`),
    })),
    ...roots.map((path) => ({
      id: `root:${path}`,
      name: pathBaseName(path),
      title: path,
      icon: <Folder size={26} aria-hidden="true" />,
      open: () => onOpen(`root:${path}`),
    })),
  ];
  return <PinnedGrid pins={pins} label="Terminals" isPreview={isPreview} />;
}

export function PillToolsGrid({
  isPreview,
  onOpen,
}: {
  isPreview: boolean;
  onOpen: (view: string) => void;
}) {
  const tools = usePins(PINNED_TOOLS_KEY, readPinnedTools);
  const pins = tools.map(({ id, shortName }) => ({
    id,
    name: shortName,
    icon: renderToolIcon(id, 26),
    open: () => onOpen(`media:${id}`),
  }));
  return <PinnedGrid pins={pins} label="Tools" isPreview={isPreview} />;
}

export function PillBookmarksGrid({
  isPreview,
  bookmarks,
}: {
  isPreview: boolean;
  bookmarks?: PillPanelBookmarkSummary[];
}) {
  if (!bookmarks) return <p className="pill-sq-copy">Loading bookmarks…</p>;
  const pins = bookmarks
    .filter((b) => b.pinned)
    .map(({ id, title, url }) => ({
      id,
      name: title || getBookmarkHost(url),
      icon: (
        <AppTile name={getBookmarkHost(url) || title} initials={getBookmarkInitials(title, url)} />
      ),
      open: () => api.openExternalUrl(url),
    }));
  return <PinnedGrid pins={pins} label="Bookmarks" isPreview={isPreview} />;
}
