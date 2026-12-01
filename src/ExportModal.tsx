import { useState } from "react";
import { Icon } from "./theme";
import { layoutOf } from "./render";
import { formatTime, type CaptureDoc } from "./types";

export type ExportFormat = "png" | "webm" | "gif" | "avi";
export type ExportScale = "1" | "1600" | "1080";

type ExportModalProps = {
  doc: CaptureDoc;
  isRecording: boolean;
  exporting: boolean;
  progress: number;
  onClose: () => void;
  onCopyStill: () => void;
  onExport: (format: ExportFormat, maxWidth: number | null) => void;
};

export default function ExportModal({
  doc,
  isRecording,
  exporting,
  progress,
  onClose,
  onCopyStill,
  onExport,
}: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>(isRecording ? "webm" : "png");
  const [scale, setScale] = useState<ExportScale>(isRecording ? "1600" : "1");

  const lay = layoutOf(doc);
  const maxWidth = scale === "1" ? null : Number(scale);
  const factor = maxWidth ? Math.min(1, maxWidth / lay.width) : 1;
  const outW = Math.round(lay.width * factor);
  const outH = Math.round(lay.height * factor);

  const formats: { id: ExportFormat; title: string; desc: string; icon: string; disabled?: boolean }[] = [
    { id: "png", title: "PNG Image", desc: "Lossless still frame", icon: "image" },
    { id: "webm", title: "WebM Video", desc: "Styled VP9 video with zooms & captions", icon: "film" },
    ...(isRecording
      ? [
          { id: "gif" as const, title: "Animated GIF", desc: "Lightweight looping GIF", icon: "filetype-gif" },
          { id: "avi" as const, title: "MJPEG AVI", desc: "Native raw recording container", icon: "camera-video" },
        ]
      : []),
  ];

  return (
    <div className="sheet-backdrop" onClick={exporting ? undefined : onClose}>
      <div className="modal export-modal" role="dialog" aria-label="Export capture" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <strong>Export {doc.title || "Capture"}</strong>
            <span>
              {outW} × {outH} px {format !== "png" ? `· ${formatTime(doc.motion.duration)}` : ""}
            </span>
          </div>
          <button className="icon-button" aria-label="Close" disabled={exporting} onClick={onClose}>
            <Icon name="x-lg" />
          </button>
        </header>

        <div className="modal-body">
          <div className="format-grid">
            {formats.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={exporting || item.disabled}
                className={format === item.id ? "format-card on" : "format-card"}
                onClick={() => setFormat(item.id)}
              >
                <Icon name={item.icon} />
                <div>
                  <strong>{item.title}</strong>
                  <span>{item.desc}</span>
                </div>
              </button>
            ))}
          </div>

          {(format === "png" || format === "webm") && (
            <div className="export-row">
              <span>Output Resolution</span>
              <div className="pill-group">
                <button type="button" className={scale === "1" ? "pill on" : "pill"} onClick={() => setScale("1")}>
                  Original
                </button>
                <button type="button" className={scale === "1600" ? "pill on" : "pill"} onClick={() => setScale("1600")}>
                  1600px
                </button>
                <button type="button" className={scale === "1080" ? "pill on" : "pill"} onClick={() => setScale("1080")}>
                  1080px
                </button>
              </div>
            </div>
          )}

          {exporting && (
            <div className="export-progress">
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <span>Rendering… {Math.round(progress * 100)}%</span>
            </div>
          )}
        </div>

        <footer className="modal-foot">
          <button type="button" className="text-button" disabled={exporting} onClick={onCopyStill}>
            <Icon name="clipboard" />
            Copy PNG
          </button>
          <div className="modal-foot-right">
            <button type="button" className="text-button" disabled={exporting} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="done" disabled={exporting} onClick={() => onExport(format, maxWidth)}>
              <Icon name="download" />
              {exporting ? "Exporting…" : `Export ${format.toUpperCase()}`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
