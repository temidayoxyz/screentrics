import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Inspector from "./Inspector";
import Stage from "./Stage";
import Timeline from "./Timeline";
import ExportModal, { type ExportFormat } from "./ExportModal";
import {
  captionAt,
  generateAutoZooms,
  layoutOf,
  overlayAt,
  renderComposition,
  zoomStateAt,
} from "./render";
import {
  defaultStyle,
  messageOf,
  type Annotation,
  type CaptureDoc,
  type CaptureStyle,
  type ProjectStudioData,
  type RecordingProject,
  type Tool,
} from "./types";
import WindowControls from "./chrome";
import { Icon, ThemeToggle } from "./theme";

const COLORS = ["#1c1c1e", "#0a84ff", "#ff3b30", "#ff9f0a", "#34c759", "#ffffff"];
const TOOLS: { id: Tool; label: string; icon: string; key: string }[] = [
  { id: "pointer", label: "Select", icon: "cursor", key: "V" },
  { id: "rect", label: "Rectangle", icon: "square", key: "R" },
  { id: "ellipse", label: "Ellipse", icon: "circle", key: "O" },
  { id: "line", label: "Line", icon: "slash-lg", key: "L" },
  { id: "arrow", label: "Arrow", icon: "arrow-up-right", key: "A" },
  { id: "text", label: "Text", icon: "type", key: "T" },
  { id: "pen", label: "Draw", icon: "pencil", key: "P" },
];

type EditorProps = {
  doc?: CaptureDoc;
  project?: RecordingProject;
  onChange?: (doc: CaptureDoc) => void;
  onProjectChange?: (project: RecordingProject) => void;
  onBack: () => void;
  onDelete: () => void;
  onNotice: (message: string) => void;
};

export default function Editor({
  doc: initialDoc,
  project: initialProject,
  onChange,
  onProjectChange,
  onBack,
  onDelete,
  onNotice,
}: EditorProps) {
  const isRecording = Boolean(initialProject);
  const [recProject, setRecProject] = useState<RecordingProject | null>(initialProject ?? null);
  const [recDoc, setRecDoc] = useState<CaptureDoc>(() =>
    initialProject
      ? projectToDoc(initialProject)
      : (initialDoc as CaptureDoc),
  );

  const doc = isRecording ? recDoc : (initialDoc as CaptureDoc);

  const updateDoc = useCallback(
    (next: CaptureDoc) => {
      if (isRecording) {
        setRecDoc(next);
      } else {
        onChange?.(next);
      }
    },
    [isRecording, onChange],
  );

  // Load studio.json for recording projects
  useEffect(() => {
    if (!initialProject) return;
    setRecProject(initialProject);
    setRecDoc(projectToDoc(initialProject));
    invoke<ProjectStudioData | null>("load_project_studio", { id: initialProject.id })
      .then((studio) => {
        if (studio) {
          setRecDoc((curr) => ({
            ...curr,
            style: { ...defaultStyle(), ...studio.style },
            motion: studio.motion ?? curr.motion,
            crop: studio.crop ?? curr.crop,
            annotations: studio.annotations ?? [],
          }));
        }
      })
      .catch(() => undefined);
  }, [initialProject?.id]);

  // Auto-save recording studio data
  useEffect(() => {
    if (!isRecording || !recProject) return;
    const timer = window.setTimeout(() => {
      const studio: ProjectStudioData = {
        style: recDoc.style,
        motion: recDoc.motion,
        crop: recDoc.crop,
        annotations: recDoc.annotations,
      };
      invoke("save_project_studio", { id: recProject.id, studio }).catch(() => undefined);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [isRecording, recProject, recDoc]);

  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const frameCache = useRef<Map<number, HTMLImageElement>>(new Map());
  const [background, setBackground] = useState<HTMLImageElement | null>(null);
  const [mode, setMode] = useState<"static" | "motion">(isRecording ? "motion" : "static");
  const [tool, setTool] = useState<Tool>("pointer");
  const [color, setColor] = useState(COLORS[1]);
  const [stroke, setStroke] = useState(4);
  const [cropMode, setCropMode] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const overlaySrc = mode === "motion" ? overlayAt(doc, playhead) : null;
  const overlay = useLoadedImage(overlaySrc);
  const [playing, setPlaying] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const historyRef = useRef<Annotation[][]>([]);
  const redoRef = useRef<Annotation[][]>([]);

  // Load still screenshot
  useEffect(() => {
    if (isRecording) return;
    let alive = true;
    setImage(null);
    invoke<string>("load_image", { id: doc.id })
      .then((url) => {
        const next = new Image();
        next.onload = () => {
          if (alive) setImage(next);
        };
        next.src = url;
      })
      .catch((error) => onNotice(messageOf(error)));
    return () => {
      alive = false;
    };
  }, [isRecording, doc.id, onNotice]);

  // Clear frame cache when switching projects
  useEffect(() => {
    frameCache.current.clear();
  }, [recProject?.id]);

  // Load frame for recording project based on playhead
  useEffect(() => {
    if (!isRecording || !recProject || recProject.frame_count === 0) return;
    const index = Math.min(
      recProject.frame_count,
      Math.max(1, Math.floor(Math.max(0, playhead) * recProject.fps) + 1),
    );
    const cached = frameCache.current.get(index);
    if (cached) {
      setImage(cached);
      return;
    }
    let alive = true;
    invoke<string>("load_project_frame", { id: recProject.id, index })
      .then((url) => {
        const img = new Image();
        img.onload = () => {
          frameCache.current.set(index, img);
          if (frameCache.current.size > 120) {
            const firstKey = frameCache.current.keys().next().value;
            if (firstKey !== undefined) frameCache.current.delete(firstKey);
          }
          if (alive) setImage(img);
        };
        img.src = url;
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isRecording, recProject, playhead]);

  useEffect(() => {
    if (!doc.style.backgroundImage) {
      setBackground(null);
      return;
    }
    const next = new Image();
    next.onload = () => setBackground(next);
    next.src = doc.style.backgroundImage;
  }, [doc.style.backgroundImage]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const limit =
      isRecording && recProject && recProject.trim_end > recProject.trim_start
        ? Math.min(doc.motion.duration, recProject.trim_end)
        : doc.motion.duration;
    const startAt = isRecording && recProject ? recProject.trim_start : 0;

    const tick = (now: number) => {
      const delta = (now - last) / 1000;
      last = now;
      setPlayhead((value) => {
        const next = value + delta;
        if (next >= limit) {
          setPlaying(false);
          return startAt;
        }
        return next;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, doc.motion.duration, isRecording, recProject]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
      if (event.code === "Space" && mode === "motion") {
        event.preventDefault();
        setPlaying((value) => !value);
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        remember();
        updateDoc({ ...doc, annotations: doc.annotations.filter((mark) => mark.id !== selectedId) });
        setSelectedId(null);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          const next = redoRef.current.pop();
          if (next) {
            historyRef.current.push(structuredClone(doc.annotations));
            updateDoc({ ...doc, annotations: next });
          }
        } else {
          const previous = historyRef.current.pop();
          if (previous) {
            redoRef.current.push(structuredClone(doc.annotations));
            updateDoc({ ...doc, annotations: previous });
          }
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && !selectedId) {
        event.preventDefault();
        void copyStillToClipboard();
      }
      const shortcuts: Record<string, Tool> = {
        v: "pointer",
        r: "rect",
        o: "ellipse",
        l: "line",
        a: "arrow",
        t: "text",
        p: "pen",
      };
      const shortcut = shortcuts[event.key.toLowerCase()];
      if (shortcut && mode === "static" && !event.metaKey && !event.ctrlKey) {
        setTool(shortcut);
        setCropMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doc, mode, selectedId, updateDoc]);

  function remember() {
    historyRef.current.push(structuredClone(doc.annotations));
    if (historyRef.current.length > 40) historyRef.current.shift();
    redoRef.current = [];
  }

  function setStyle(partial: Partial<CaptureStyle>) {
    updateDoc({ ...doc, style: { ...doc.style, ...partial } });
  }

  async function useBackgroundFile(file: File) {
    if (file.size > 4_000_000) {
      onNotice("Choose a background image under 4 MB.");
      return;
    }
    const url = await file.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      bytes.forEach((value) => {
        binary += String.fromCharCode(value);
      });
      return `data:${file.type || "image/png"};base64,${btoa(binary)}`;
    });
    setStyle({ backgroundMode: "image", backgroundImage: url });
  }

  function renderCurrentCanvas(maxWidth: number | null = null) {
    if (!image) return null;
    const lay = layoutOf(doc);
    const scale = maxWidth ? Math.min(1, maxWidth / lay.width) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(lay.width * scale);
    canvas.height = Math.round(lay.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const z = mode === "motion" ? zoomStateAt(doc, playhead) : { zoom: 1, focusX: 0, focusY: 0 };
    renderComposition(ctx, image, image.naturalWidth, image.naturalHeight, doc, {
      zoom: z.zoom,
      focusX: z.focusX,
      focusY: z.focusY,
      cursor: isRecording && recProject ? cursorAt(recProject, playhead) : null,
      caption: mode === "motion" ? captionAt(doc, playhead) : null,
      overlay: mode === "motion" ? overlay : null,
      selectedId: null,
      showCrop: false,
      background,
    });
    return canvas;
  }

  async function copyStillToClipboard() {
    const canvas = renderCurrentCanvas(null);
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not encode image.");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      onNotice("Copied PNG to clipboard.");
    } catch {
      onNotice("Clipboard copy is unavailable in this webview. Use Export PNG instead.");
    }
  }

  async function handleExport(format: ExportFormat, maxWidth: number | null) {
    if (format === "png") {
      const canvas = renderCurrentCanvas(maxWidth);
      if (!canvas) return;
      setExporting(true);
      setExportProgress(0.5);
      try {
        const path = await invoke<string | null>("pick_save_path", {
          defaultName: fileName(doc.title, "png"),
          extension: "png",
        });
        if (!path) return;
        const data = canvas.toDataURL("image/png").split(",")[1];
        await invoke("write_export", { path, dataBase64: data });
        setExportOpen(false);
        onNotice(`Saved ${path}`);
      } catch (error) {
        onNotice(messageOf(error));
      } finally {
        setExporting(false);
        setExportProgress(0);
      }
      return;
    }

    if (format === "gif" && recProject) {
      setExporting(true);
      setExportProgress(0.3);
      try {
        const path = await invoke<string | null>("pick_save_path", {
          defaultName: fileName(doc.title, "gif"),
          extension: "gif",
        });
        if (!path) return;
        await invoke("export_project_gif", { id: recProject.id, path });
        setExportProgress(1);
        setExportOpen(false);
        onNotice(`Saved ${path}`);
      } catch (error) {
        onNotice(messageOf(error));
      } finally {
        setExporting(false);
        setExportProgress(0);
      }
      return;
    }

    if (format === "avi" && recProject) {
      setExporting(true);
      setExportProgress(0.3);
      try {
        const path = await invoke<string | null>("pick_save_path", {
          defaultName: fileName(doc.title, "avi"),
          extension: "avi",
        });
        if (!path) return;
        await invoke("export_project_avi", { id: recProject.id, path });
        setExportProgress(1);
        setExportOpen(false);
        onNotice(`Saved ${path}`);
      } catch (error) {
        onNotice(messageOf(error));
      } finally {
        setExporting(false);
        setExportProgress(0);
      }
      return;
    }

    // WebM video export
    if (!image) return;
    setExporting(true);
    setExportProgress(0);
    setPlaying(false);
    try {
      const lay = layoutOf(doc);
      const scale = maxWidth ? Math.min(1, maxWidth / lay.width) : Math.min(1, 1600 / lay.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(lay.width * scale);
      canvas.height = Math.round(lay.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      const fps = isRecording && recProject ? Math.min(30, Math.max(10, Math.round(recProject.fps))) : 30;
      const recorder = new MediaRecorder(canvas.captureStream(fps), { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      const overlays = new Map<string, HTMLImageElement>();
      await Promise.all(
        (doc.motion.images ?? []).map(async (clip) => {
          if (overlays.has(clip.src)) return;
          overlays.set(clip.src, await loadImage(clip.src));
        }),
      );
      recorder.start();
      const startTime = isRecording && recProject ? recProject.trim_start : 0;
      const endTime =
        isRecording && recProject && recProject.trim_end > recProject.trim_start
          ? Math.min(doc.motion.duration, recProject.trim_end)
          : doc.motion.duration;
      const span = Math.max(0.2, endTime - startTime);
      const frames = Math.max(1, Math.round(span * fps));

      for (let frame = 0; frame < frames; frame += 1) {
        const time = startTime + frame / fps;
        let frameSource: HTMLImageElement = image;
        if (isRecording && recProject) {
          const idx = Math.min(
            recProject.frame_count,
            Math.max(1, Math.floor(time * recProject.fps) + 1),
          );
          let loaded = frameCache.current.get(idx);
          if (!loaded) {
            const url = await invoke<string>("load_project_frame", { id: recProject.id, index: idx });
            loaded = await loadImage(url);
            frameCache.current.set(idx, loaded);
          }
          frameSource = loaded;
        }
        const src = overlayAt(doc, time);
        const z = zoomStateAt(doc, time);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        renderComposition(ctx, frameSource, frameSource.naturalWidth, frameSource.naturalHeight, doc, {
          zoom: z.zoom,
          focusX: z.focusX,
          focusY: z.focusY,
          cursor: isRecording && recProject ? cursorAt(recProject, time) : null,
          caption: captionAt(doc, time),
          overlay: src ? overlays.get(src) ?? null : null,
          selectedId: null,
          showCrop: false,
          background,
        });
        setExportProgress((frame + 1) / frames);
        await wait(1000 / fps);
      }
      recorder.stop();
      await stopped;
      const blob = new Blob(chunks, { type: "video/webm" });
      const path = await invoke<string | null>("pick_save_path", {
        defaultName: fileName(doc.title, "webm"),
        extension: "webm",
      });
      if (!path) return;
      const data = await blobToBase64(blob);
      await invoke("write_export", { path, dataBase64: data });
      setExportOpen(false);
      onNotice(`Saved ${path}`);
    } catch (error) {
      onNotice(messageOf(error));
    } finally {
      setExporting(false);
      setExportProgress(0);
    }
  }

  function handleAutoZoom() {
    if (!recProject) return;
    const zooms = generateAutoZooms(recProject.cursor, recProject.fps, doc.motion.duration);
    if (zooms.length === 0) {
      onNotice("No sustained cursor pauses detected to auto-zoom.");
      return;
    }
    updateDoc({ ...doc, motion: { ...doc.motion, zooms } });
    onNotice(`Added ${zooms.length} smart zoom segment${zooms.length > 1 ? "s" : ""}.`);
  }

  const selected = doc.annotations.find((mark) => mark.id === selectedId) ?? null;
  const textMark = selected?.kind === "text" && editingText === selected.id ? selected : null;
  const currentZoom = zoomStateAt(doc, playhead);

  return (
    <div className={mode === "motion" ? "editor motion" : "editor"}>
      <header className="topbar" data-tauri-drag-region>
        <div className="title-group" data-tauri-drag-region>
          <button className="base" onClick={onBack} title="Back to Library">
            <Icon name="arrow-left" />
            <span>Library</span>
          </button>
          <span className="crumb-sep">/</span>
          <span className={isRecording ? "kind-badge rec" : "kind-badge"}>
            {isRecording ? "Recording" : "Still"}
          </span>
          <input
            className="title-input"
            aria-label="Capture title"
            value={doc.title}
            onChange={(event) => {
              const title = event.target.value;
              updateDoc({ ...doc, title });
              if (isRecording && recProject) {
                const updated = { ...recProject, name: title };
                setRecProject(updated);
                onProjectChange?.(updated);
              }
            }}
          />
          <button
            className={confirmDelete ? "trash armed" : "trash"}
            aria-label={confirmDelete ? "Confirm delete" : "Delete capture"}
            onClick={() => {
              if (confirmDelete) onDelete();
              else {
                setConfirmDelete(true);
                window.setTimeout(() => setConfirmDelete(false), 2500);
              }
            }}
          >
            {confirmDelete ? "Delete?" : <Icon name="trash" />}
          </button>
        </div>

        <div className="segment" role="tablist" aria-label="Editor mode">
          <button
            role="tab"
            aria-selected={mode === "static"}
            className={mode === "static" ? "on" : ""}
            onClick={() => {
              setMode("static");
              setPlaying(false);
            }}
          >
            <Icon name="pencil-square" />
            <span>Annotate</span>
          </button>
          <button
            role="tab"
            aria-selected={mode === "motion"}
            className={mode === "motion" ? "on" : ""}
            onClick={() => {
              setMode("motion");
              setCropMode(false);
            }}
          >
            <Icon name="film" />
            <span>{isRecording ? "Timeline" : "Motion"}</span>
          </button>
        </div>

        <div className="top-actions">
          <button
            className={cropMode ? "text-button on" : "text-button"}
            onClick={() => {
              setCropMode((value) => !value);
              setMode("static");
            }}
          >
            <Icon name="crop" />
            <span>Crop</span>
          </button>
          <button className="text-button" onClick={() => void copyStillToClipboard()} title="Copy frame as PNG (Ctrl+C)">
            <Icon name="clipboard" />
            <span>Copy</span>
          </button>
          <button className="done" onClick={() => setExportOpen(true)}>
            <Icon name="download" />
            <span>Export</span>
          </button>
          <ThemeToggle />
          <WindowControls />
        </div>
      </header>

      <Stage
        doc={doc}
        image={image}
        background={background}
        tool={tool}
        color={color}
        stroke={stroke}
        mode={mode}
        playhead={playhead}
        zoom={currentZoom.zoom}
        focusX={currentZoom.focusX}
        focusY={currentZoom.focusY}
        cursor={isRecording && recProject ? cursorAt(recProject, playhead) : null}
        caption={captionAt(doc, playhead)}
        overlay={overlay}
        cropMode={cropMode}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onChange={updateDoc}
        onEditText={setEditingText}
        onHistory={remember}
      />

      {textMark && (
        <input
          className="text-editor"
          value={textMark.text ?? ""}
          autoFocus
          aria-label="Annotation text"
          onChange={(event) =>
            updateDoc({
              ...doc,
              annotations: doc.annotations.map((mark) =>
                mark.id === textMark.id ? { ...mark, text: event.target.value } : mark,
              ),
            })
          }
          onBlur={() => setEditingText(null)}
          onKeyDown={(event) => {
            if (event.key === "Enter") setEditingText(null);
          }}
        />
      )}

      <Inspector
        doc={doc}
        image={image}
        isRecording={isRecording}
        onStyle={setStyle}
        onImage={useBackgroundFile}
        onAutoZoom={handleAutoZoom}
        onClearZooms={() => updateDoc({ ...doc, motion: { ...doc.motion, zooms: [] } })}
      />

      {mode === "static" ? (
        <div className="mark-bar">
          {TOOLS.map((item) => (
            <button
              key={item.id}
              className={tool === item.id ? "tool on" : "tool"}
              aria-label={`${item.label} (${item.key})`}
              title={`${item.label} (${item.key})`}
              aria-pressed={tool === item.id}
              onClick={() => {
                setTool(item.id);
                setCropMode(false);
              }}
            >
              <Icon name={item.icon} />
            </button>
          ))}
          <span className="swatch-gap" />
          {COLORS.map((swatch) => (
            <button
              key={swatch}
              className={color === swatch ? "color on" : "color"}
              style={{ background: swatch }}
              aria-label={swatch}
              onClick={() => {
                setColor(swatch);
                if (selectedId) {
                  updateDoc({
                    ...doc,
                    annotations: doc.annotations.map((mark) =>
                      mark.id === selectedId ? { ...mark, color: swatch } : mark,
                    ),
                  });
                }
              }}
            />
          ))}
          <label className="weight">
            {selected?.kind === "text" ? "Size" : "Weight"}
            <input
              type="range"
              min={selected?.kind === "text" ? 16 : 2}
              max={selected?.kind === "text" ? 96 : 16}
              value={selected?.kind === "text" ? selected.size ?? 32 : stroke}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (selected?.kind === "text") {
                  updateDoc({
                    ...doc,
                    annotations: doc.annotations.map((mark) =>
                      mark.id === selected.id ? { ...mark, size: value } : mark,
                    ),
                  });
                } else {
                  setStroke(value);
                  if (selected) {
                    updateDoc({
                      ...doc,
                      annotations: doc.annotations.map((mark) =>
                        mark.id === selected.id ? { ...mark, stroke: value } : mark,
                      ),
                    });
                  }
                }
              }}
            />
          </label>
        </div>
      ) : (
        <Timeline
          doc={doc}
          playhead={playhead}
          playing={playing}
          isRecording={isRecording}
          trimStart={recProject?.trim_start ?? 0}
          trimEnd={recProject?.trim_end}
          onTrimChange={(trim_start, trim_end) => {
            if (!recProject) return;
            const updated = { ...recProject, trim_start, trim_end };
            setRecProject(updated);
            onProjectChange?.(updated);
          }}
          onPlayhead={setPlayhead}
          onToggle={() => setPlaying((value) => !value)}
          onChange={(motion) => updateDoc({ ...doc, motion })}
        />
      )}

      {exportOpen && (
        <ExportModal
          doc={doc}
          isRecording={isRecording}
          exporting={exporting}
          progress={exportProgress}
          onClose={() => setExportOpen(false)}
          onCopyStill={() => void copyStillToClipboard()}
          onExport={(format, maxWidth) => void handleExport(format, maxWidth)}
        />
      )}
    </div>
  );
}

function projectToDoc(project: RecordingProject): CaptureDoc {
  const duration = Math.max(0.5, project.frame_count / Math.max(1, project.fps));
  return {
    id: project.id,
    title: project.name,
    createdAt: project.created_at * 1000,
    width: project.width || 1280,
    height: project.height || 720,
    style: defaultStyle(),
    annotations: [],
    crop: { x: 0, y: 0, w: 1, h: 1 },
    motion: { duration, zooms: [], texts: [], images: [] },
  };
}

function cursorAt(project: RecordingProject, time: number): [number, number] | null {
  if (!project.cursor.length) return null;
  const idx = Math.min(project.cursor.length - 1, Math.max(0, Math.floor(time * project.fps)));
  return project.cursor[idx] ?? null;
}

function fileName(title: string, extension: string) {
  const clean = title.replace(/[^\w\- ]+/g, "").trim() || "Screentrics";
  return `${clean}.${extension}`;
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read the image."));
    img.src = src;
  });
}

function useLoadedImage(src: string | null) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) {
      setImage(null);
      return;
    }
    let cancel = false;
    loadImage(src)
      .then((img) => {
        if (!cancel) setImage(img);
      })
      .catch(() => {
        if (!cancel) setImage(null);
      });
    return () => {
      cancel = true;
    };
  }, [src]);
  return image;
}

function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the video."));
    reader.readAsDataURL(blob);
  });
}
