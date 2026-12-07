import { useEffect, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { formatTime, messageOf, type Captured, type RecordingProject, type RecordingStatus } from "./types";
import { Icon } from "./theme";

export default function Widget() {
  const [status, setStatus] = useState<RecordingStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Make body transparent for the floating pill
  useEffect(() => {
    document.documentElement.classList.add("widget-mode");
    return () => document.documentElement.classList.remove("widget-mode");
  }, []);

  // Poll recording status so widget reflects active recording from anywhere
  useEffect(() => {
    let alive = true;
    const poll = () => {
      invoke<RecordingStatus>("recording_status")
        .then((next) => {
          if (alive) setStatus(next.running ? next : null);
        })
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 220);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  async function openStudio() {
    const main = await WebviewWindow.getByLabel("main");
    await main?.show();
    await main?.unminimize();
    await main?.setFocus();
  }

  async function hideWidget() {
    await getCurrentWindow().hide();
  }

  async function captureArea() {
    setError("");
    setBusy(true);
    try {
      localStorage.setItem("screentrics-region-intent", "screenshot");
      const bounds = await invoke<{ x: number; y: number; width: number; height: number }>("primary_bounds");
      const overlay = await WebviewWindow.getByLabel("overlay");
      if (!overlay) throw new Error("Overlay unavailable");
      await overlay.setPosition(new PhysicalPosition(bounds.x, bounds.y));
      await overlay.setSize(new PhysicalSize(bounds.width, bounds.height));
      await getCurrentWindow().hide();
      await overlay.show();
      await overlay.setFocus();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function captureDisplay() {
    setError("");
    setBusy(true);
    const win = getCurrentWindow();
    try {
      await win.hide();
      await new Promise((r) => window.setTimeout(r, 180));
      const captured = await invoke<Captured>("capture_monitor", { index: 0 });
      await emit("widget-captured", captured);
      await openStudio();
    } catch (e) {
      setError(messageOf(e));
      await win.show();
    } finally {
      setBusy(false);
    }
  }

  async function startDisplayRecording() {
    setError("");
    setBusy(true);
    try {
      const id = await invoke<string>("start_recording", {
        kind: "monitor",
        targetId: "0",
        name: "Display recording",
      });
      setStatus({
        running: true,
        paused: false,
        frames: 0,
        fps: 10,
        elapsedSecs: 0,
        error: "",
        projectId: id,
      });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function togglePause() {
    if (!status?.running) return;
    if (status.paused) await invoke("resume_recording");
    else await invoke("pause_recording");
    setStatus((curr) => (curr ? { ...curr, paused: !curr.paused } : null));
  }

  async function stopRecording() {
    setBusy(true);
    try {
      const project = await invoke<RecordingProject>("stop_recording");
      setStatus(null);
      await emit("widget-project-created", project);
      await openStudio();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function discardRecording() {
    setBusy(true);
    try {
      await invoke("cancel_recording");
      setStatus(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function startDragging(e: React.PointerEvent) {
    if (e.button !== 0) return;
    try {
      await getCurrentWindow().startDragging();
    } catch {
      // fallback to data-tauri-drag-region
    }
  }

  return (
    <div className="widget-shell">
      <div className="widget-pill">
        <div
          className="widget-drag"
          data-tauri-drag-region
          title="Drag widget"
          onPointerDown={(e) => void startDragging(e)}
        >
          <Icon name="grip-vertical" />
        </div>

        {status?.running ? (
          <>
            <div className="widget-rec-info" data-tauri-drag-region>
              <span className={status.paused ? "rec-dot paused" : "rec-dot"} />
              <span className="widget-timer">{formatTime(status.elapsedSecs)}</span>
            </div>
            <div className="widget-actions">
              <button className="widget-btn" title={status.paused ? "Resume" : "Pause"} onClick={() => void togglePause()}>
                <Icon name={status.paused ? "play-fill" : "pause-fill"} />
              </button>
              <button className="widget-btn" title="Discard" disabled={busy} onClick={() => void discardRecording()}>
                <Icon name="trash" />
              </button>
              <button className="widget-btn stop" title="Stop & Edit" disabled={busy} onClick={() => void stopRecording()}>
                <Icon name="stop-fill" />
                <span>Stop</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="widget-actions">
              <button
                className="widget-btn primary"
                title="Record primary display"
                disabled={busy}
                onClick={() => void startDisplayRecording()}
              >
                <Icon name="record-circle" />
                <span>Record</span>
              </button>
              <button className="widget-btn" title="Area screenshot" disabled={busy} onClick={() => void captureArea()}>
                <Icon name="crop" />
                <span>Area</span>
              </button>
              <button className="widget-btn" title="Display screenshot" disabled={busy} onClick={() => void captureDisplay()}>
                <Icon name="display" />
                <span>Screen</span>
              </button>
            </div>
            <span className="widget-sep" />
            <div className="widget-actions">
              <button className="widget-btn icon" title="Open Screentrics Studio" onClick={() => void openStudio()}>
                <Icon name="window-stack" />
              </button>
              <button className="widget-btn icon" title="Hide widget" onClick={() => void hideWidget()}>
                <Icon name="x-lg" />
              </button>
            </div>
          </>
        )}
      </div>
      {error && <div className="widget-error">{error}</div>}
    </div>
  );
}
