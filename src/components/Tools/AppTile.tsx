import { memo, useState } from "react";

function tileHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

export const AppTile = memo(function AppTile({
  name,
  initials,
  icon,
}: {
  name: string;
  initials: string;
  icon?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showIcon = Boolean(icon && icon !== failedSrc);
  if (showIcon) {
    return (
      <span className="app-tile has-icon" aria-hidden="true">
        <img
          className="app-tile-img"
          src={icon}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => setFailedSrc(icon ?? null)}
        />
      </span>
    );
  }
  const hue = tileHue(name);
  return (
    <span
      className="app-tile"
      aria-hidden="true"
      style={
        {
          "--app-hue": String(hue),
        } as React.CSSProperties
      }
    >
      {initials}
    </span>
  );
});
