import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Volume1, Volume2, VolumeX } from "lucide-react";
import { createVolumeControl, type OutputVolume } from "../../lib/pillVolume";
import { localOsLabel } from "../../lib/platform";
import { api } from "../../lib/tauri";

export function PillVolume({ isPreview }: { isPreview: boolean }) {
  const [open, setOpen] = useState(false);
  const speaker = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const [volume, setVolume] = useState<OutputVolume | null>(
    isPreview ? { level: 60, muted: false } : null,
  );
  const update = useMemo(() => createVolumeControl(api.pillOutputVolume, setVolume), []);

  useEffect(() => {
    if (isPreview || localOsLabel !== "Windows") return;
    void update();
    const timer = window.setInterval(() => void update(), 1000);
    return () => window.clearInterval(timer);
  }, [isPreview, update]);

  const change = (patch: Partial<OutputVolume>) => {
    if (!volume || isPreview) return;
    setVolume({ ...volume, ...patch });
    void update(patch);
  };
  const { level = 0, muted = false } = volume ?? {};
  const Icon = muted || !level ? VolumeX : level < 50 ? Volume1 : Volume2;
  const label = muted ? "Unmute system audio" : "Mute system audio";
  return (
    <div
      className="pill-volume"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(event) => {
        if (!event.currentTarget.querySelector("input:active, :focus-visible")) setOpen(false);
      }}
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          speaker.current?.focus();
          setOpen(false);
        }
      }}
    >
      <button
        ref={speaker}
        className="pill-media-btn"
        type="button"
        disabled={isPreview || !volume}
        aria-label={label}
        aria-controls={popoverId}
        aria-expanded={open}
        onClick={() => change({ muted: !muted })}
      >
        <Icon size={16} />
      </button>
      <div id={popoverId} hidden={!open} className="pill-volume-popover">
        <span>{volume ? `${level}%` : "N/A"}</span>
        <input
          type="range"
          aria-label="System volume"
          aria-orientation="vertical"
          min={0}
          max={100}
          value={level}
          aria-valuetext={`${level}%${muted ? ", muted" : ""}`}
          disabled={isPreview || !volume}
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onLostPointerCapture={(event) => {
            if (!event.currentTarget.closest(".pill-volume:hover")) setOpen(false);
          }}
          onChange={(event) => change({ level: event.currentTarget.valueAsNumber })}
        />
      </div>
    </div>
  );
}
