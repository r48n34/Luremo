import {
  Bookmark,
  Clock,
  CloudUpload,
  EyeOff,
  FilePenLine,
  FileText,
  FolderOpen,
  HardDrive,
  KeyRound,
  Monitor,
  Paperclip,
  Settings2,
  ShieldCheck,
  Terminal,
  type LucideIcon,
} from "lucide-react";

type GuideItem = [icon: LucideIcon, title: string, description: string];

const synced: GuideItem[] = [
  [
    FileText,
    "Markdown notes",
    "Saved .md and .mdx files keep their names and folders within the vault.",
  ],
  [Bookmark, "Bookmarks", "Titles, URLs, groups, notes, and pinned status."],
  [Settings2, "Appearance and editor", "Your theme, editor mode, and font size."],
  [Clock, "Automatic sync", "Whether to sync at startup and how often to sync afterward."],
  [
    Terminal,
    "Terminal profiles",
    "Pane layouts, shells, commands, working directories, and environment variables saved in profiles.",
  ],
];

const local: GuideItem[] = [
  [FilePenLine, "Unsaved edits", "Save your changes before syncing to include the latest version."],
  [
    Paperclip,
    "Attachments",
    "Links in notes sync, but separate images, PDFs, and other non-Markdown files stay here.",
  ],
  [
    EyeOff,
    "Hidden items and empty folders",
    "Sync skips empty folders and names starting with a dot, such as .obsidian.",
  ],
  [
    FolderOpen,
    "Local paths",
    "Choose your vault location and terminal directory roots on each device.",
  ],
  [Monitor, "Desktop preferences", "Desktop Pill settings, window opacity, and backdrop."],
  [
    KeyRound,
    "GitHub sign-in",
    "Your sign-in token and OAuth client ID stay out of the sync repository.",
  ],
];

function GuideList({ items }: { items: GuideItem[] }) {
  return (
    <ul
      className="aui-card-desc"
      style={{ display: "grid", gap: 12, padding: 0, marginTop: 12, listStyle: "none" }}
    >
      {items.map(([Icon, title, description]) => (
        <li key={title} style={{ display: "flex", gap: 9 }}>
          <Icon size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong style={{ color: "var(--aui-ink)" }}>{title}</strong>
            <div>{description}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function SyncGuide() {
  return (
    <details className="aui-card">
      <summary className="aui-card-title" style={{ cursor: "pointer" }}>
        What syncs with GitHub?
      </summary>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))",
          gap: 20,
          marginTop: 16,
          lineHeight: 1.5,
        }}
      >
        <div>
          <strong className="aui-badge success">
            <CloudUpload size={14} aria-hidden="true" /> Syncs with GitHub
          </strong>
          <GuideList items={synced} />
        </div>
        <div>
          <strong className="aui-badge">
            <HardDrive size={14} aria-hidden="true" /> Stays on this device
          </strong>
          <GuideList items={local} />
        </div>
      </div>
      <div className="token-kind-hint is-warn" style={{ marginTop: 16 }}>
        <ShieldCheck size={15} aria-hidden="true" />
        <span>
          Use a private repository. Anyone with read access can see saved commands and environment
          variables. Keep secrets out of synced items, even if you plan to delete them later. Git
          history can retain deleted content.
        </span>
      </div>
    </details>
  );
}
