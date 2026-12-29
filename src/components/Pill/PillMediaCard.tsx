import type { MouseEvent } from "react";
import { Music2, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { formatMediaRemaining, formatMediaTime } from "../../lib/pill";
import type { PillMediaControlAction, PillMediaSnapshot } from "../../types";
import { PillVolume } from "./PillVolume";

export interface PillMediaCardProps {
  media: PillMediaSnapshot | null;
  positionMs: number;
  onControl?: (action: PillMediaControlAction) => void;
  onSeek?: (positionMs: number) => void;
  isPreview?: boolean;
}

export function PillMediaCard({
  media,
  positionMs,
  onControl,
  onSeek,
  isPreview = false,
}: PillMediaCardProps) {
  const hasTrack = Boolean(media?.active);
  const durationMs = hasTrack ? Math.max(0, media?.durationMs ?? 0) : 0;
  const clampedPos =
    durationMs > 0 ? Math.min(durationMs, Math.max(0, positionMs)) : Math.max(0, positionMs);
  const progressPct = durationMs > 0 ? (clampedPos / durationMs) * 100 : 0;

  const handleSeekClick = (e: MouseEvent<HTMLDivElement>) => {
    if (isPreview || !media?.canSeek || durationMs <= 0 || !onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(Math.round(ratio * durationMs));
  };

  return (
    <div className="pill-media-card">
      {hasTrack && media?.thumbnailDataUrl && (
        <div
          className="pill-media-ambient"
          style={{ backgroundImage: `url(${media.thumbnailDataUrl})` }}
          aria-hidden="true"
        />
      )}
      <div className="pill-media-top">
        <div className="pill-media-art-wrap">
          {hasTrack && media?.thumbnailDataUrl ? (
            <img
              src={media.thumbnailDataUrl}
              alt={`${media.title} cover art`}
              className="pill-media-art"
              draggable={false}
            />
          ) : (
            <div className="pill-media-art pill-media-art-fallback" aria-hidden="true">
              <Music2 size={20} strokeWidth={1.75} />
            </div>
          )}
        </div>

        <div className="pill-media-meta">
          <div className="pill-media-title" title={hasTrack ? media?.title : "Nothing playing"}>
            {hasTrack ? media?.title : "Nothing playing"}
          </div>
          <div className="pill-media-artist" title={hasTrack ? media?.artist : undefined}>
            {hasTrack
              ? media?.artist || media?.album || media?.sourceApp || "Media"
              : "Start Spotify, browser audio, or a music player"}
          </div>
          {hasTrack && media?.sourceApp && (
            <div className="pill-media-source">{media.sourceApp}</div>
          )}
        </div>
      </div>

      <div className="pill-media-progress-wrap">
        <div
          className={`pill-media-track-hit ${hasTrack && media?.canSeek && !isPreview ? "is-seekable" : ""}`}
          role="progressbar"
          aria-label="Track progress"
          aria-valuemin={0}
          aria-valuemax={durationMs}
          aria-valuenow={clampedPos}
          onClick={handleSeekClick}
        >
          <div className="pill-media-track">
            <div
              className="pill-media-fill"
              style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
            />
          </div>
        </div>
        <div className="pill-media-times">
          <span>{hasTrack ? formatMediaTime(clampedPos) : "00:00"}</span>
          <span>{hasTrack ? formatMediaRemaining(clampedPos, durationMs) : "-00:00"}</span>
        </div>
      </div>

      <div className="pill-media-controls">
        <button
          type="button"
          className="pill-media-btn"
          aria-label="Previous track"
          title="Previous track"
          disabled={isPreview || !hasTrack || media?.canSkipPrev === false}
          onClick={() => onControl?.("previous")}
        >
          <SkipBack size={14} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="pill-media-btn is-primary"
          aria-label={media?.isPlaying ? "Pause" : "Play"}
          title={media?.isPlaying ? "Pause" : "Play"}
          disabled={isPreview || !hasTrack}
          onClick={() => onControl?.("toggle")}
        >
          {media?.isPlaying ? (
            <Pause size={15} strokeWidth={2.2} />
          ) : (
            <Play size={15} strokeWidth={2.2} style={{ marginLeft: 1 }} />
          )}
        </button>
        <button
          type="button"
          className="pill-media-btn"
          aria-label="Next track"
          title="Next track"
          disabled={isPreview || !hasTrack || media?.canSkipNext === false}
          onClick={() => onControl?.("next")}
        >
          <SkipForward size={14} strokeWidth={2} />
        </button>
        <PillVolume isPreview={isPreview} />
      </div>
    </div>
  );
}
