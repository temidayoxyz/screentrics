import { useRef, useState } from "react";
import type { CaptureDoc, ImageClip, TextClip, ZoomClip } from "./types";
import { formatTime, motionOf, uid } from "./types";
import { Icon } from "./theme";

type SelectedClip =
  | { kind: "zooms"; id: string }
  | { kind: "texts"; id: string }
  | { kind: "images"; id: string }
  | null;

type TimelineProps = {
  doc: CaptureDoc;
  playhead: number;
  playing: boolean;
  isRecording?: boolean;
  trimStart?: number;
  trimEnd?: number;
  onTrimChange?: (start: number, end: number) => void;
  onPlayhead: (time: number) => void;
  onToggle: () => void;
  onChange: (motion: CaptureDoc["motion"]) => void;
};

export default function Timeline({
  doc,
  playhead,
  playing,
  isRecording,
  trimStart = 0,
  trimEnd,
  onTrimChange,
  onPlayhead,
  onToggle,
  onChange,
}: TimelineProps) {
  const motion = motionOf(doc.motion);
  const duration = Math.max(0.2, motion.duration);
  const effectiveTrimEnd = trimEnd !== undefined && trimEnd > trimStart ? Math.min(duration, trimEnd) : duration;
  const laneRef = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<SelectedClip>(null);

  function timeAt(clientX: number) {
    const lane = laneRef.current;
    if (!lane) return 0;
    const rect = lane.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * duration;
  }

  function seek(event: React.PointerEvent<HTMLDivElement>) {
    setSelected(null);
    onPlayhead(timeAt(event.clientX));
  }

  function addZoom() {
    const start = Math.min(playhead, Math.max(0, duration - 0.8));
    const clip: ZoomClip = {
      id: uid(),
      start,
      end: Math.min(duration, start + 1.4),
      scale: 1.6,
      focusX: 0,
      focusY: 0,
    };
    onChange({ ...motion, zooms: [...motion.zooms, clip] });
    setSelected({ kind: "zooms", id: clip.id });
  }

  function addCaption() {
    const start = Math.min(playhead, Math.max(0, duration - 0.8));
    const clip: TextClip = {
      id: uid(),
      start,
      end: Math.min(duration, start + 1.8),
      text: "Caption",
    };
    onChange({ ...motion, texts: [...motion.texts, clip] });
    setSelected({ kind: "texts", id: clip.id });
  }

  function splitAtPlayhead() {
    onChange({
      ...motion,
      zooms: splitClips(motion.zooms, playhead),
      texts: splitClips(motion.texts, playhead),
      images: splitClips(motion.images, playhead),
    });
  }

  function deleteSelected() {
    if (!selected) return;
    onChange({
      ...motion,
      [selected.kind]: motion[selected.kind].filter((c) => c.id !== selected.id),
    });
    setSelected(null);
  }

  function addImage(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const start = Math.min(playhead, Math.max(0, duration - 0.8));
      const clip: ImageClip = {
        id: uid(),
        start,
        end: Math.min(duration, start + 1.8),
        src: String(reader.result),
      };
      onChange({ ...motion, images: [...motion.images, clip] });
      setSelected({ kind: "images", id: clip.id });
    };
    reader.readAsDataURL(file);
  }

  function dragClip(kind: "zooms" | "texts" | "images", id: string, event: React.PointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setSelected({ kind, id });
    const startX = event.clientX;
    const lane = laneRef.current;
    if (!lane) return;
    const width = lane.getBoundingClientRect().width;
    const original = motion[kind].find((clip) => clip.id === id);
    if (!original) return;
    const move = (ev: PointerEvent) => {
      const delta = ((ev.clientX - startX) / width) * duration;
      const span = original.end - original.start;
      let start = original.start + delta;
      start = Math.max(0, Math.min(duration - span, start));
      const next = motion[kind].map((clip) => (clip.id === id ? { ...clip, start, end: start + span } : clip));
      onChange({ ...motion, [kind]: next });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function setDuration(nextDuration: number) {
    onChange({
      duration: nextDuration,
      zooms: motion.zooms.map((clip) => clampClip(clip, nextDuration)),
      texts: motion.texts.map((clip) => clampClip(clip, nextDuration)),
      images: motion.images.map((clip) => clampClip(clip, nextDuration)),
    });
    if (playhead > nextDuration) onPlayhead(nextDuration);
  }

  const selectedZoom = selected?.kind === "zooms" ? motion.zooms.find((c) => c.id === selected.id) : null;
  const activeText =
    (selected?.kind === "texts" ? motion.texts.find((c) => c.id === selected.id) : null) ??
    motion.texts.find((clip) => playhead >= clip.start && playhead <= clip.end);

  const tickCount = Math.min(12, Math.max(2, Math.ceil(duration)));

  return (
    <div className="timeline">
      <div className="timeline-bar">
        <div className="timeline-tools">
          <button
            className="tool"
            title="Split clips at playhead"
            aria-label="Split at playhead"
            onClick={splitAtPlayhead}
          >
            <Icon name="scissors" />
          </button>
          <span className="tool-gap" aria-hidden="true" />
          <button title="Add caption" aria-label="Add caption" onClick={addCaption}>
            <Icon name="type" />
            <span>Caption</span>
          </button>
          <button title="Add overlay image" aria-label="Add image" onClick={() => imageInput.current?.click()}>
            <Icon name="image" />
            <span>Overlay</span>
          </button>
          <button title="Add zoom segment" aria-label="Add zoom" onClick={addZoom}>
            <Icon name="zoom-in" />
            <span>Zoom</span>
          </button>
          {isRecording && onTrimChange && (
            <>
              <span className="tool-gap" aria-hidden="true" />
              <button
                title="Set trim start to playhead"
                onClick={() => onTrimChange(Math.min(playhead, effectiveTrimEnd - 0.3), effectiveTrimEnd)}
              >
                <Icon name="chevron-bar-right" />
                <span>In</span>
              </button>
              <button
                title="Set trim end to playhead"
                onClick={() => onTrimChange(trimStart, Math.max(playhead, trimStart + 0.3))}
              >
                <Icon name="chevron-bar-left" />
                <span>Out</span>
              </button>
            </>
          )}
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              addImage(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>

        <div className="transport">
          <span className="timecode">{formatTime(playhead)}</span>
          <button aria-label="Go to start" onClick={() => onPlayhead(isRecording ? trimStart : 0)}>
            <Icon name="skip-start-fill" />
          </button>
          <button className="play" aria-label={playing ? "Pause" : "Play"} onClick={onToggle}>
            <Icon name={playing ? "pause-fill" : "play-fill"} />
          </button>
          <button aria-label="Go to end" onClick={() => onPlayhead(isRecording ? effectiveTrimEnd : duration)}>
            <Icon name="skip-end-fill" />
          </button>
          <span className="timecode">{formatTime(duration)}</span>
        </div>

        <div className="timeline-right">
          {selected && (
            <button className="clip-delete-btn" onClick={deleteSelected} title="Delete selected clip">
              <Icon name="trash" />
              <span>Remove</span>
            </button>
          )}
          {!isRecording && (
            <label className="duration">
              <select value={duration} aria-label="Duration" onChange={(event) => setDuration(Number(event.target.value))}>
                {[3, 5, 8, 12, 15, 20].map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds}s
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      <div className="lanes" ref={laneRef} onPointerDown={seek}>
        <div className="ruler">
          {Array.from({ length: tickCount + 1 }, (_, i) => {
            const t = (i / tickCount) * duration;
            return (
              <span key={i} style={{ left: `${(t / duration) * 100}%` }}>
                {formatTime(t)}
              </span>
            );
          })}
        </div>
        <div className="lane">
          <em>Text</em>
          {motion.texts.map((clip) => (
            <button
              key={clip.id}
              className={selected?.id === clip.id ? "clip text on" : "clip text"}
              style={clipStyle(clip, duration)}
              onPointerDown={(event) => dragClip("texts", clip.id, event)}
            >
              {clip.text}
            </button>
          ))}
        </div>
        <div className="lane">
          <em>Image</em>
          {motion.images.map((clip) => (
            <button
              key={clip.id}
              className={selected?.id === clip.id ? "clip image on" : "clip image"}
              style={clipStyle(clip, duration)}
              onPointerDown={(event) => dragClip("images", clip.id, event)}
            >
              Image
            </button>
          ))}
        </div>
        <div className="lane">
          <em>Zoom</em>
          {motion.zooms.map((clip) => (
            <button
              key={clip.id}
              className={selected?.id === clip.id ? "clip zoom on" : "clip zoom"}
              style={clipStyle(clip, duration)}
              onPointerDown={(event) => dragClip("zooms", clip.id, event)}
            >
              {clip.scale.toFixed(1)}×
            </button>
          ))}
        </div>
        <div className="lane film">
          {isRecording && trimStart > 0 && (
            <span className="trim-mask" style={{ left: 0, width: `${(trimStart / duration) * 100}%` }} />
          )}
          {isRecording && effectiveTrimEnd < duration && (
            <span
              className="trim-mask"
              style={{ left: `${(effectiveTrimEnd / duration) * 100}%`, width: `${((duration - effectiveTrimEnd) / duration) * 100}%` }}
            />
          )}
          <i style={{ width: `${(playhead / duration) * 100}%` }} />
          <i />
          <b>
            {isRecording
              ? `Trim ${formatTime(trimStart)} – ${formatTime(effectiveTrimEnd)}`
              : `${duration.toFixed(1)}s`}
          </b>
        </div>
        <div className="playhead" style={{ left: `${(playhead / duration) * 100}%` }} />
      </div>

      {activeText && (
        <div className="clip-inspector">
          <label className="caption-edit">
            <span>Caption</span>
            <input
              value={activeText.text}
              onChange={(event) =>
                onChange({
                  ...motion,
                  texts: motion.texts.map((clip) => (clip.id === activeText.id ? { ...clip, text: event.target.value } : clip)),
                })
              }
            />
          </label>
        </div>
      )}

      {selectedZoom && (
        <div className="clip-inspector">
          <label className="clip-field">
            <span>Zoom</span>
            <input
              type="range"
              min={1.1}
              max={2.6}
              step={0.05}
              value={selectedZoom.scale}
              onChange={(e) =>
                onChange({
                  ...motion,
                  zooms: motion.zooms.map((c) => (c.id === selectedZoom.id ? { ...c, scale: Number(e.target.value) } : c)),
                })
              }
            />
            <em>{selectedZoom.scale.toFixed(2)}×</em>
          </label>
          <label className="clip-field">
            <span>Target X</span>
            <input
              type="range"
              min={-80}
              max={80}
              step={2}
              value={selectedZoom.focusX ?? 0}
              onChange={(e) =>
                onChange({
                  ...motion,
                  zooms: motion.zooms.map((c) => (c.id === selectedZoom.id ? { ...c, focusX: Number(e.target.value) } : c)),
                })
              }
            />
            <em>{selectedZoom.focusX ?? 0}</em>
          </label>
          <label className="clip-field">
            <span>Target Y</span>
            <input
              type="range"
              min={-80}
              max={80}
              step={2}
              value={selectedZoom.focusY ?? 0}
              onChange={(e) =>
                onChange({
                  ...motion,
                  zooms: motion.zooms.map((c) => (c.id === selectedZoom.id ? { ...c, focusY: Number(e.target.value) } : c)),
                })
              }
            />
            <em>{selectedZoom.focusY ?? 0}</em>
          </label>
        </div>
      )}
    </div>
  );
}

function splitClips<T extends { id: string; start: number; end: number }>(clips: T[], time: number) {
  const minSpan = 0.12;
  const next: T[] = [];
  for (const clip of clips) {
    if (time > clip.start + minSpan && time < clip.end - minSpan) {
      next.push({ ...clip, end: time }, { ...clip, id: uid(), start: time });
    } else {
      next.push(clip);
    }
  }
  return next;
}

function clampClip<T extends { start: number; end: number }>(clip: T, duration: number): T {
  const end = Math.min(duration, clip.end);
  const start = Math.min(clip.start, Math.max(0, end - 0.12));
  return { ...clip, start, end };
}

function clipStyle(clip: { start: number; end: number }, duration: number) {
  const left = `${(clip.start / duration) * 100}%`;
  const width = `${Math.max(3, ((clip.end - clip.start) / duration) * 100)}%`;
  return { left, width };
}
