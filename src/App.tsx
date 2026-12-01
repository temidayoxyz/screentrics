import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Editor from "./Editor";
import Library, { useCaptureEvents } from "./Library";
import RegionOverlay from "./RegionOverlay";
import {
  createDoc,
  isDoc,
  loadSettings,
  messageOf,
  saveSettings,
  type AppSettings,
  type Captured,
  type CaptureDoc,
  type ProjectSummary,
  type RecordingProject,
} from "./types";

type LibraryPayload = { captures: unknown[]; thumbs: { id: string; thumb: string }[] };

export default function App() {
  if (new URLSearchParams(window.location.search).get("view") === "overlay") return <RegionOverlay />;
  return <Studio />;
}

function Studio() {
  const [docs, setDocs] = useState<CaptureDoc[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refreshProjects = useCallback(() => {
    invoke<ProjectSummary[]>("list_projects")
      .then((list) => setProjects(list))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    invoke<LibraryPayload>("load_library")
      .then((payload) => {
        const loaded = payload.captures.filter(isDoc).sort((a, b) => b.createdAt - a.createdAt);
        setDocs(loaded);
        setThumbs(Object.fromEntries(payload.thumbs.map((thumb) => [thumb.id, thumb.thumb])));
        setReady(true);
      })
      .catch((error) => setNotice(messageOf(error)));
    refreshProjects();
  }, [refreshProjects]);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      invoke("save_library", { captures: docs }).catch((error) => setNotice(messageOf(error)));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [docs, ready]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const onCapture = useCallback((captured: Captured, title: string) => {
    const doc = createDoc(captured, title);
    setDocs((current) => [doc, ...current.filter((item) => item.id !== doc.id)]);
    setThumbs((current) => ({ ...current, [captured.id]: captured.thumb }));
    setActiveProjectId(null);
    setActiveId(doc.id);
    setNotice("");
  }, []);

  const onProjectCreated = useCallback(
    (project: RecordingProject) => {
      refreshProjects();
      setActiveId(null);
      setActiveProjectId(project.id);
      setNotice("");
    },
    [refreshProjects],
  );

  const onError = useCallback((message: string) => {
    if (message) setNotice(message);
  }, []);

  useCaptureEvents(onCapture, onError);

  const activeDoc = docs.find((doc) => doc.id === activeId) ?? null;
  const activeProject = projects.find((p) => p.project.id === activeProjectId)?.project ?? null;

  function removeDoc(id: string) {
    setDocs((current) => current.filter((doc) => doc.id !== id));
    if (activeId === id) setActiveId(null);
  }

  function removeProject(id: string) {
    invoke("delete_project", { id })
      .then(() => {
        setProjects((curr) => curr.filter((p) => p.project.id !== id));
        if (activeProjectId === id) setActiveProjectId(null);
      })
      .catch((error) => setNotice(messageOf(error)));
  }

  function handleSettings(next: AppSettings) {
    setSettings(next);
    saveSettings(next);
  }

  return (
    <div className="studio">
      {activeProject ? (
        <Editor
          key={activeProject.id}
          project={activeProject}
          onProjectChange={(updated) => {
            setProjects((curr) =>
              curr.map((p) => (p.project.id === updated.id ? { ...p, project: updated } : p)),
            );
            invoke("save_project", { project: updated }).catch(() => undefined);
          }}
          onBack={() => {
            setActiveProjectId(null);
            refreshProjects();
          }}
          onDelete={() => removeProject(activeProject.id)}
          onNotice={setNotice}
        />
      ) : activeDoc ? (
        <Editor
          key={activeDoc.id}
          doc={activeDoc}
          onChange={(next) => setDocs((current) => current.map((doc) => (doc.id === next.id ? next : doc)))}
          onBack={() => setActiveId(null)}
          onDelete={() => removeDoc(activeDoc.id)}
          onNotice={setNotice}
        />
      ) : (
        <Library
          docs={docs}
          thumbs={thumbs}
          projects={projects}
          busy={busy}
          settings={settings}
          onSettings={handleSettings}
          onOpen={(id) => {
            setActiveProjectId(null);
            setActiveId(id);
          }}
          onOpenProject={(proj) => {
            setActiveId(null);
            setActiveProjectId(proj.id);
          }}
          onCapture={onCapture}
          onProjectCreated={onProjectCreated}
          onDelete={removeDoc}
          onDeleteProject={removeProject}
          onError={onError}
          onBusy={setBusy}
        />
      )}
      {notice && <div className="notice">{notice}</div>}
    </div>
  );
}
