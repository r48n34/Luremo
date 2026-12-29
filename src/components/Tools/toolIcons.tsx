import {
  Archive,
  Crop,
  FileText,
  Film,
  Image as ImageIcon,
  Mic,
  Minimize2,
  Music,
  Pipette,
  QrCode,
  Send,
  Wrench,
} from "lucide-react";
import type { MediaToolId } from "../../lib/mediaTools";

export function renderToolIcon(id: MediaToolId, size = 20) {
  switch (id) {
    case "image-converter":
      return <ImageIcon size={size} strokeWidth={1.65} />;
    case "image-editor":
      return <Crop size={size} strokeWidth={1.65} />;
    case "image-optimizer":
      return <Minimize2 size={size} strokeWidth={1.65} />;
    case "gif-studio":
      return <Film size={size} strokeWidth={1.65} />;
    case "pdf-studio":
      return <FileText size={size} strokeWidth={1.65} />;
    case "qr-studio":
      return <QrCode size={size} strokeWidth={1.65} />;
    case "color-studio":
      return <Pipette size={size} strokeWidth={1.65} />;
    case "archive-studio":
      return <Archive size={size} strokeWidth={1.65} />;
    case "audio-extractor":
      return <Music size={size} strokeWidth={1.65} />;
    case "sound-recorder":
      return <Mic size={size} strokeWidth={1.65} />;
    case "api-client":
      return <Send size={size} strokeWidth={1.65} />;
    default:
      return <Wrench size={size} strokeWidth={1.65} />;
  }
}
