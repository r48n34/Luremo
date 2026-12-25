import { memo } from "react";
import { hasActiveBackdrop, isSafeImageDataUrl, type BackdropConfig } from "../../lib/backdrop";
import type { AppBackgroundImage } from "../../types";

interface AppBackdropProps {
  config: BackdropConfig;
  image: AppBackgroundImage | null;
}

export const AppBackdrop = memo(function AppBackdrop({ config, image }: AppBackdropProps) {
  const showImage = config.imageEnabled && Boolean(image && isSafeImageDataUrl(image.dataUrl));
  const showAnim = config.animation !== "none";

  if (!hasActiveBackdrop(config, showImage)) {
    return null;
  }

  return (
    <div className="app-backdrop" aria-hidden="true">
      {showImage && image && (
        <div
          className="app-backdrop-image"
          data-fit={config.imageFit}
          data-blurred={config.imageBlur > 0 ? "true" : "false"}
          style={{ backgroundImage: `url("${image.dataUrl}")` }}
        />
      )}
      {showAnim && (
        <div className="app-backdrop-anim" data-anim={config.animation}>
          <span className="app-backdrop-layer app-backdrop-layer-1" />
          <span className="app-backdrop-layer app-backdrop-layer-2" />
          <span className="app-backdrop-layer app-backdrop-layer-3" />
        </div>
      )}
    </div>
  );
});
