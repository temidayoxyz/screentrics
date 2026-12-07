import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type {
  AppSettings,
  Captured,
  ProjectSummary,
  RecordingProject,
  RecordingStatus,
  SourcePreview,
} from "./types";
import { formatTime, messageOf } from "./types";
import WindowControls from "./chrome";
import { Icon, ThemeToggle } from "./theme";

type LibraryProps = {
  docs: { id: string; title: string; createdAt: number }[];
  thumbs: Record<string, string>;
  projects: ProjectSummary[];
  busy: boolean;
  settings: AppSettings;
  onSettings: (next: AppSettings) => void;
  onOpen: (id: string) => void;
  onOpenProject: (project: RecordingProject) => void;
  onCapture: (captured: Captured, title: string) => void;
  onProjectCreated: (project: RecordingProject) => void;
  onDelete: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onError: (message: string) => void;
  onBusy: (busy: boolean) => void;
};

type CaptureIntent = "screenshot" | "record";
type PickerKind = "monitor" | "window" | null;
type FilterKind = "all" | "recordings" | "stills";

export default function Library({
  docs,
  thumbs,
  projects,
  busy,
  settings,
  onSettings,
  onOpen,
  onOpenProject,
  onCapture,
  onProjectCreated,
  onDelete,
  onDeleteProject,
  onError,
  onBusy,
}: LibraryProps) {
  const [intent, setIntent] = useState<CaptureIntent>("record");
  const [picker, setPicker] = useState<{ mode: CaptureIntent; kind: PickerKind } | null>(null);
  const [previews, setPreviews] = useState<SourcePreview[]>([]);
  const [loadingPreviews, setLoadingPreviews] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [search, setSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [countdown, setCountdown] = useState<{
    seconds: number;
    kind: "monitor" | "window" | "region";
    id: string;
    label: string;
  } | null>(null);

  const [recStatus, setRecStatus] = useState<RecordingStatus | null>(null);

  // Poll recording status when active
  useEffect(() => {
    if (!recStatus?.running) return;
    const timer = window.setInterval(() => {
      invoke<RecordingStatus>("recording_status")
        .then((next) => {
          setRecStatus(next);
          if (next.error) onError(next.error);
        })
        .catch(() => undefined);
    }, 150);
    return () => window.clearInterval(timer);
  }, [recStatus?.running, onError]);

  // Countdown tick
  useEffect(() => {
    if (!countdown) return;
    if (countdown.seconds <= 0) {
      const target = countdown;
      setCountdown(null);
      void beginRecordingNow(target.kind, target.id, target.label);
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdown((curr) => (curr ? { ...curr, seconds: curr.seconds - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  async function openSourcePicker(mode: CaptureIntent, kind: "monitor" | "window") {
    onError("");
    setPickerQuery("");
    setPicker({ mode, kind });
    setLoadingPreviews(true);
    try {
      const list = await invoke<SourcePreview[]>("list_source_previews");
      setPreviews(list);
      const matching = list.filter((item) => item.kind === kind);
      if (mode === "screenshot" && kind === "monitor" && matching.length === 1) {
        setPicker(null);
        await grabMonitor(Number(matching[0].id), matching[0].label);
      }
    } catch (error) {
      onError(messageOf(error));
      setPicker(null);
    } finally {
      setLoadingPreviews(false);
    }
  }

  async function grabMonitor(index: number, title: string) {
    setPicker(null);
    onBusy(true);
    const window = getCurrentWindow();
    try {
      await window.hide();
      await wait(180);
      const captured = await invoke<Captured>("capture_monitor", { index });
      onCapture(captured, title || "Screen");
    } catch (error) {
      onError(messageOf(error));
    } finally {
      await window.show();
      await window.setFocus();
      onBusy(false);
    }
  }

  async function grabWindow(item: SourcePreview) {
    setPicker(null);
    onBusy(true);
    try {
      const captured = await invoke<Captured>("capture_window", { id: item.id });
      onCapture(captured, item.label || item.detail || "Window");
    } catch (error) {
      onError(messageOf(error));
    } finally {
      onBusy(false);
    }
  }

  // Listen for area selection when Screen Record -> Area is used
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        const stop = await listen<{ nx: number; ny: number; nw: number; nh: number }>(
          "region-record-selected",
          (event) => {
            const { nx, ny, nw, nh } = event.payload;
            const targetId = `${nx.toFixed(4)},${ny.toFixed(4)},${nw.toFixed(4)},${nh.toFixed(4)}`;
            void beginRecordingNow("region", targetId, "Area recording");
          },
        );
        if (!alive) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  async function grabArea(mode: CaptureIntent = "screenshot") {
    onError("");
    onBusy(true);
    try {
      localStorage.setItem("screentrics-region-intent", mode);
      const bounds = await invoke<{ x: number; y: number; width: number; height: number }>("primary_bounds");
      const overlay = await WebviewWindow.getByLabel("overlay");
      if (!overlay) throw new Error("The capture overlay is not available.");
      await overlay.setPosition(new PhysicalPosition(bounds.x, bounds.y));
      await overlay.setSize(new PhysicalSize(bounds.width, bounds.height));
      await getCurrentWindow().hide();
      await overlay.show();
      await overlay.setFocus();
    } catch (error) {
      localStorage.removeItem("screentrics-region-intent");
      onError(messageOf(error));
      await getCurrentWindow().show();
    } finally {
      onBusy(false);
    }
  }

  function scheduleRecording(item: { kind: "monitor" | "window" | "region"; id: string; label: string }) {
    setPicker(null);
    if (settings.countdown > 0) {
      setCountdown({
        seconds: settings.countdown,
        kind: item.kind,
        id: item.id,
        label: item.label,
      });
    } else {
      void beginRecordingNow(item.kind, item.id, item.label);
    }
  }

  async function beginRecordingNow(kind: "monitor" | "window" | "region", targetId: string, name: string) {
    onError("");
    try {
      if (settings.hideOnRecord) {
        await getCurrentWindow().minimize();
        await wait(140);
      }
      const projectId = await invoke<string>("start_recording", { kind, targetId, name });
      // Always surface the floating recording count widget on screen while recording
      const widget = await WebviewWindow.getByLabel("widget").catch(() => null);
      if (widget) {
        await widget.show();
      }
      setRecStatus({
        running: true,
        paused: false,
        frames: 0,
        fps: 10,
        elapsedSecs: 0,
        error: "",
        projectId,
      });
    } catch (error) {
      onError(messageOf(error));
      await getCurrentWindow().unminimize();
      await getCurrentWindow().setFocus();
    }
  }

  async function togglePauseRecording() {
    if (!recStatus?.running) return;
    try {
      if (recStatus.paused) {
        await invoke("resume_recording");
      } else {
        await invoke("pause_recording");
      }
      setRecStatus((curr) => (curr ? { ...curr, paused: !curr.paused } : null));
    } catch (error) {
      onError(messageOf(error));
    }
  }

  async function stopRecording() {
    onBusy(true);
    try {
      const project = await invoke<RecordingProject>("stop_recording");
      setRecStatus(null);
      await getCurrentWindow().unminimize();
      await getCurrentWindow().show();
      await getCurrentWindow().setFocus();
      onProjectCreated(project);
    } catch (error) {
      onError(messageOf(error));
    } finally {
      onBusy(false);
    }
  }

  async function cancelRecording() {
    onBusy(true);
    try {
      await invoke("cancel_recording");
      setRecStatus(null);
    } catch (error) {
      onError(messageOf(error));
    } finally {
      onBusy(false);
    }
  }

  const unifiedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const recItems = projects.map((summary) => ({
      kind: "recording" as const,
      id: summary.project.id,
      title: summary.project.name,
      createdAt: summary.project.created_at * 1000,
      thumb: summary.thumb,
      duration: summary.project.frame_count / Math.max(1, summary.project.fps),
      width: summary.project.width,
      height: summary.project.height,
      project: summary.project,
    }));
    const stillItems = docs.map((doc) => ({
      kind: "still" as const,
      id: doc.id,
      title: doc.title,
      createdAt: doc.createdAt,
      thumb: thumbs[doc.id] ?? null,
    }));

    return [...recItems, ...stillItems]
      .filter((item) => {
        if (filter === "recordings" && item.kind !== "recording") return false;
        if (filter === "stills" && item.kind !== "still") return false;
        if (q && !item.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [projects, docs, thumbs, filter, search]);

  const filteredPreviews = useMemo(() => {
    if (!picker) return [];
    const q = pickerQuery.trim().toLowerCase();
    return previews.filter(
      (p) =>
        p.kind === picker.kind &&
        (!q || p.label.toLowerCase().includes(q) || p.detail.toLowerCase().includes(q)),
    );
  }, [previews, picker, pickerQuery]);

  async function popOutWidget() {
    try {
      const widget = await WebviewWindow.getByLabel("widget");
      if (!widget) {
        onError("Desktop widget is available in the Tauri desktop app.");
        return;
      }
      await widget.show();
      await widget.setFocus();
      await getCurrentWindow().hide();
    } catch (error) {
      onError(messageOf(error));
    }
  }

  return (
    <div className="library">
      <header className="library-head" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <span className="mark" aria-hidden="true" />
          <div>
            <h1>Screentrics</h1>
            <p>Local screen recorder &amp; studio</p>
          </div>
        </div>

        <label className="search-box">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Search captures…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>

        <div className="head-utils">
          <button
            className="text-button"
            title="Switch to floating desktop widget"
            onClick={() => void popOutWidget()}
          >
            <Icon name="pip" />
            <span>Widget</span>
          </button>
          <button
            className="icon-button"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts"
            onClick={() => setShortcutsOpen(true)}
          >
            <Icon name="question-lg" />
          </button>
          <button
            className="icon-button"
            aria-label="Settings"
            title="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Icon name="gear" />
          </button>
          <ThemeToggle />
          <WindowControls />
        </div>
      </header>

      {/* Cap-inspired Capture Dock */}
      <section className="capture-dock" aria-label="New capture">
        {recStatus?.running ? (
          <div className="rec-bar">
            <div className="rec-live">
              <span className={recStatus.paused ? "rec-dot paused" : "rec-dot"} />
              <strong>{recStatus.paused ? "Paused" : "Recording"}</strong>
              <span className="rec-timer">{formatTime(recStatus.elapsedSecs)}</span>
              <span className="rec-frames">{recStatus.frames} frames</span>
            </div>
            <div className="rec-controls">
              <button className="text-button" onClick={() => void togglePauseRecording()}>
                <Icon name={recStatus.paused ? "play-fill" : "pause-fill"} />
                <span>{recStatus.paused ? "Resume" : "Pause"}</span>
              </button>
              <button className="text-button" onClick={() => void cancelRecording()} disabled={busy}>
                <Icon name="x-lg" />
                <span>Discard</span>
              </button>
              <button className="stop-cta" onClick={() => void stopRecording()} disabled={busy}>
                <Icon name="stop-fill" />
                <span>Stop &amp; Edit</span>
              </button>
            </div>
          </div>
        ) : countdown ? (
          <div className="rec-bar countdown">
            <div className="rec-live">
              <span className="count-pill">{countdown.seconds}</span>
              <strong>Starting recording of {countdown.label}…</strong>
            </div>
            <button className="text-button" onClick={() => setCountdown(null)}>
              <Icon name="x-lg" />
              <span>Cancel</span>
            </button>
          </div>
        ) : (
          <div className="dock-inner">
            <div className="intent-switch" role="tablist" aria-label="Capture mode">
              <button
                role="tab"
                aria-selected={intent === "record"}
                className={intent === "record" ? "intent-btn on" : "intent-btn"}
                onClick={() => setIntent("record")}
              >
                <Icon name="record-circle" />
                <span>Screen Record</span>
              </button>
              <button
                role="tab"
                aria-selected={intent === "screenshot"}
                className={intent === "screenshot" ? "intent-btn on" : "intent-btn"}
                onClick={() => setIntent("screenshot")}
              >
                <Icon name="camera" />
                <span>Screenshot</span>
              </button>
            </div>

            <div className="dock-actions">
              {intent === "record" ? (
                <>
                  <button
                    className="dock-action primary"
                    disabled={busy}
                    onClick={() => void grabArea("record")}
                  >
                    <Icon name="crop" />
                    <span>Area</span>
                  </button>
                  <button
                    className="dock-action"
                    disabled={busy}
                    onClick={() => void openSourcePicker("record", "window")}
                  >
                    <Icon name="window" />
                    <span>Window</span>
                  </button>
                  <button
                    className="dock-action"
                    disabled={busy}
                    onClick={() => void openSourcePicker("record", "monitor")}
                  >
                    <Icon name="display" />
                    <span>Display</span>
                  </button>
                  <button
                    className="countdown-chip"
                    title="Countdown timer before recording"
                    onClick={() => {
                      const next = settings.countdown === 0 ? 3 : settings.countdown === 3 ? 5 : 0;
                      onSettings({ ...settings, countdown: next });
                    }}
                  >
                    <Icon name="stopwatch" />
                    <span>{settings.countdown === 0 ? "No delay" : `${settings.countdown}s`}</span>
                  </button>
                </>
              ) : (
                <>
                  <button className="dock-action primary" disabled={busy} onClick={() => void grabArea("screenshot")}>
                    <Icon name="crop" />
                    <span>Area</span>
                  </button>
                  <button
                    className="dock-action"
                    disabled={busy}
                    onClick={() => void openSourcePicker("screenshot", "window")}
                  >
                    <Icon name="window" />
                    <span>Window</span>
                  </button>
                  <button
                    className="dock-action"
                    disabled={busy}
                    onClick={() => void openSourcePicker("screenshot", "monitor")}
                  >
                    <Icon name="display" />
                    <span>Display</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Filter Bar */}
      <div className="library-toolbar">
        <div className="filter-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={filter === "all"}
            className={filter === "all" ? "filter-tab on" : "filter-tab"}
            onClick={() => setFilter("all")}
          >
            All <span>{projects.length + docs.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={filter === "recordings"}
            className={filter === "recordings" ? "filter-tab on" : "filter-tab"}
            onClick={() => setFilter("recordings")}
          >
            Recordings <span>{projects.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={filter === "stills"}
            className={filter === "stills" ? "filter-tab on" : "filter-tab"}
            onClick={() => setFilter("stills")}
          >
            Screenshots <span>{docs.length}</span>
          </button>
        </div>
        <span className="local-pill">
          <Icon name="shield-check" />
          Stored locally
        </span>
      </div>

      {/* Grid or Empty State */}
      {unifiedItems.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">
            <Icon name={search ? "search" : "collection-play"} />
          </div>
          <strong>{search ? "No matching captures" : "Your studio is ready"}</strong>
          <p>
            {search
              ? "Try a different search term or switch filters."
              : "Record a screen or window with smart cursor zoom, or snap an area screenshot to annotate and style."}
          </p>
        </div>
      ) : (
        <div className="grid">
          {unifiedItems.map((item) => (
            <article key={`${item.kind}-${item.id}`} className="card">
              <button
                className="card-open"
                onClick={() =>
                  item.kind === "recording" ? onOpenProject(item.project) : onOpen(item.id)
                }
              >
                <div className="card-thumb">
                  {item.thumb ? <img src={item.thumb} alt="" /> : <span className="thumb-missing" />}
                  <span className={item.kind === "recording" ? "card-badge rec" : "card-badge"}>
                    <Icon name={item.kind === "recording" ? "film" : "image"} />
                    {item.kind === "recording" ? formatTime(item.duration) : "Still"}
                  </span>
                </div>
                <span className="card-meta">
                  <strong>{item.title}</strong>
                  <em>
                    {new Date(item.createdAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </em>
                </span>
              </button>
              <button
                className="card-delete"
                aria-label={`Delete ${item.title}`}
                onClick={() =>
                  item.kind === "recording" ? onDeleteProject(item.id) : onDelete(item.id)
                }
              >
                <Icon name="trash" />
              </button>
            </article>
          ))}
        </div>
      )}

      {/* Live Visual Source Picker Modal */}
      {picker && (
        <div className="sheet-backdrop" onClick={() => setPicker(null)}>
          <div
            className="modal picker-modal"
            role="dialog"
            aria-label={picker.kind === "monitor" ? "Choose a display" : "Choose a window"}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="modal-head">
              <div>
                <strong>
                  {picker.mode === "record" ? "Record " : "Capture "}
                  {picker.kind === "monitor" ? "Display" : "Window"}
                </strong>
                <span>Select a source to {picker.mode === "record" ? "start recording" : "capture"}</span>
              </div>
              <div className="picker-head-actions">
                <button
                  className="icon-button"
                  title="Refresh sources"
                  onClick={() => void openSourcePicker(picker.mode, picker.kind!)}
                >
                  <Icon name="arrow-clockwise" />
                </button>
                <button className="icon-button" aria-label="Close" onClick={() => setPicker(null)}>
                  <Icon name="x-lg" />
                </button>
              </div>
            </header>

            {picker.kind === "window" && (
              <div className="picker-search">
                <Icon name="search" />
                <input
                  type="search"
                  placeholder="Filter open windows…"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  autoFocus
                />
              </div>
            )}

            <div className="picker-grid">
              {loadingPreviews ? (
                Array.from({ length: 4 }, (_, i) => <div key={i} className="picker-skeleton" />)
              ) : filteredPreviews.length === 0 ? (
                <p className="picker-empty">No matching {picker.kind === "monitor" ? "displays" : "windows"} found.</p>
              ) : (
                filteredPreviews.map((item) => (
                  <button
                    key={`${item.kind}-${item.id}`}
                    className="source-card"
                    onClick={() => {
                      if (picker.mode === "record") {
                        scheduleRecording(item);
                      } else if (item.kind === "monitor") {
                        void grabMonitor(Number(item.id), item.label);
                      } else {
                        void grabWindow(item);
                      }
                    }}
                  >
                    <div className="source-thumb">
                      <img src={item.thumb} alt="" />
                    </div>
                    <div className="source-meta">
                      <strong>{item.label}</strong>
                      <span>{item.detail}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {settingsOpen && (
        <div className="sheet-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="modal settings-modal" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <strong>Settings</strong>
                <span>Recording &amp; workspace preferences</span>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setSettingsOpen(false)}>
                <Icon name="x-lg" />
              </button>
            </header>
            <div className="modal-body">
              <div className="setting-row">
                <div>
                  <strong>Recording countdown</strong>
                  <span>Delay before display or window recording starts</span>
                </div>
                <div className="pill-group">
                  {([0, 3, 5] as const).map((sec) => (
                    <button
                      key={sec}
                      className={settings.countdown === sec ? "pill on" : "pill"}
                      onClick={() => onSettings({ ...settings, countdown: sec })}
                    >
                      {sec === 0 ? "Off" : `${sec}s`}
                    </button>
                  ))}
                </div>
              </div>
              <label className="setting-row">
                <div>
                  <strong>Minimize window while recording</strong>
                  <span>Keep Screentrics out of full-display recordings</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.hideOnRecord}
                  onChange={(e) => onSettings({ ...settings, hideOnRecord: e.target.checked })}
                />
              </label>
              <label className="setting-row">
                <div>
                  <strong>Show cursor in recordings</strong>
                  <span>Render pointer overlay on recorded frames by default</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showCursorDefault}
                  onChange={(e) => onSettings({ ...settings, showCursorDefault: e.target.checked })}
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Shortcuts Modal */}
      {shortcutsOpen && (
        <div className="sheet-backdrop" onClick={() => setShortcutsOpen(false)}>
          <div className="modal settings-modal" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <strong>Keyboard Shortcuts</strong>
                <span>Quick actions in the Studio Editor</span>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setShortcutsOpen(false)}>
                <Icon name="x-lg" />
              </button>
            </header>
            <div className="modal-body shortcuts-list">
              {[
                ["V", "Select tool"],
                ["R / O / L / A", "Rectangle / Ellipse / Line / Arrow"],
                ["T / P", "Text / Freehand Pen"],
                ["Ctrl + Z / Ctrl + Shift + Z", "Undo / Redo annotation"],
                ["Ctrl + C", "Copy frame as PNG"],
                ["Delete", "Remove selected annotation"],
                ["Space", "Play / Pause timeline"],
              ].map(([key, label]) => (
                <div key={key} className="shortcut-row">
                  <span>{label}</span>
                  <kbd>{key}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function useCaptureEvents(onCapture: (captured: Captured, title: string) => void, onError: (message: string) => void) {
  useEffect(() => {
    let alive = true;
    const stops: Array<() => void> = [];
    void import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        const captured = await listen<Captured>("region-captured", (event) => onCapture(event.payload, "Area capture"));
        const failed = await listen<{ message: string }>("region-failed", (event) => onError(event.payload.message));
        if (!alive) {
          captured();
          failed();
          return;
        }
        stops.push(captured, failed);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
  }, [onCapture, onError]);
}
