use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use image::codecs::jpeg::JpegEncoder;
use image::{ExtendedColorType, RgbaImage};
use serde::Serialize;
use tauri::State;

use crate::capture::{self, PreviewTarget};
use crate::export;
use crate::project::{self, Project};
use crate::record::{self, RecState};

pub struct RecorderManager {
    pub rec: Arc<RecState>,
    pub active_id: Mutex<Option<String>>,
}

impl RecorderManager {
    pub fn new() -> Self {
        Self {
            rec: Arc::new(RecState::new()),
            active_id: Mutex::new(None),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcePreviewDto {
    pub kind: String,
    pub id: String,
    pub label: String,
    pub detail: String,
    pub width: u32,
    pub height: u32,
    pub thumb: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub running: bool,
    pub paused: bool,
    pub frames: u32,
    pub fps: f64,
    pub elapsed_secs: f64,
    pub error: String,
    pub project_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub project: Project,
    pub thumb: Option<String>,
}

fn safe_project_id(id: &str) -> Result<(), String> {
    if (4..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Ok(())
    } else {
        Err("Invalid project identifier.".into())
    }
}

fn new_project_id() -> String {
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("rec-{millis:x}")
}

fn rgba_to_jpeg_data_url(width: u32, height: u32, rgba: Vec<u8>) -> Result<String, String> {
    let img = RgbaImage::from_raw(width, height, rgba)
        .ok_or_else(|| "Invalid preview image buffer.".to_string())?;
    let rgb = image::DynamicImage::ImageRgba8(img).into_rgb8();
    let mut bytes = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(Cursor::new(&mut bytes), 76);
    encoder
        .encode(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
        .map_err(|e| e.to_string())?;
    Ok(format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn list_source_previews() -> Result<Vec<SourcePreviewDto>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let previews = capture::source_previews()?;
        let mut out = Vec::with_capacity(previews.len());
        for p in previews {
            let (kind, id) = match p.target {
                PreviewTarget::Monitor(idx) => ("monitor".to_string(), idx.to_string()),
                PreviewTarget::Window(wid) => ("window".to_string(), wid),
                PreviewTarget::Region { .. } => continue,
            };
            let thumb = rgba_to_jpeg_data_url(p.width, p.height, p.rgba)?;
            out.push(SourcePreviewDto {
                kind,
                id,
                label: p.label,
                detail: p.detail,
                width: p.width,
                height: p.height,
                thumb,
            });
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn start_recording(
    state: State<'_, RecorderManager>,
    kind: String,
    target_id: String,
    name: String,
) -> Result<String, String> {
    if state.rec.running.load(Ordering::SeqCst) {
        return Err("A recording is already in progress.".into());
    }
    let target = match kind.as_str() {
        "monitor" => {
            let index = target_id
                .parse::<usize>()
                .map_err(|_| "Invalid monitor index.".to_string())?;
            PreviewTarget::Monitor(index)
        }
        "window" => {
            capture::focus_window_by_id(&target_id);
            PreviewTarget::Window(target_id)
        }
        "region" => {
            let parts: Vec<f64> = target_id
                .split(',')
                .filter_map(|s| s.trim().parse::<f64>().ok())
                .collect();
            if parts.len() != 4 {
                return Err("Invalid recording region.".to_string());
            }
            PreviewTarget::Region {
                nx: parts[0],
                ny: parts[1],
                nw: parts[2],
                nh: parts[3],
            }
        }
        _ => return Err("Unsupported recording target.".into()),
    };
    let id = new_project_id();
    let clean_name = if name.trim().is_empty() {
        "Screen recording".to_string()
    } else {
        name.trim().to_string()
    };
    let project = project::create(id.clone(), clean_name, &target)
        .map_err(|e| format!("Could not create recording project. {e}"))?;
    if let Ok(mut slot) = state.active_id.lock() {
        *slot = Some(id.clone());
    }
    record::start_on(project, target, &state.rec);
    Ok(id)
}

#[tauri::command]
pub fn recording_status(state: State<'_, RecorderManager>) -> RecordingStatus {
    let frames = state.rec.frames.load(Ordering::SeqCst);
    let error = state
        .rec
        .error
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();
    let project_id = state.active_id.lock().ok().and_then(|s| s.clone());
    RecordingStatus {
        running: state.rec.running.load(Ordering::SeqCst),
        paused: state.rec.pause.load(Ordering::SeqCst),
        frames,
        fps: project::FPS,
        elapsed_secs: frames as f64 / project::FPS,
        error,
        project_id,
    }
}

#[tauri::command]
pub fn pause_recording(state: State<'_, RecorderManager>) {
    state.rec.pause.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn resume_recording(state: State<'_, RecorderManager>) {
    state.rec.pause.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub async fn stop_recording(state: State<'_, RecorderManager>) -> Result<Project, String> {
    let rec = Arc::clone(&state.rec);
    let id = state
        .active_id
        .lock()
        .ok()
        .and_then(|mut s| s.take())
        .ok_or_else(|| "No active recording.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        record::finish(&rec);
        let path = project::projects_dir().join(&id).join("project.json");
        project::load(&path).map_err(|e| format!("Could not load finished recording. {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cancel_recording(state: State<'_, RecorderManager>) -> Result<(), String> {
    let rec = Arc::clone(&state.rec);
    let id = state.active_id.lock().ok().and_then(|mut s| s.take());
    tauri::async_runtime::spawn_blocking(move || {
        record::finish(&rec);
        if let Some(pid) = id {
            let dir = project::projects_dir().join(pid);
            let _ = fs::remove_dir_all(dir);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn list_projects() -> Vec<ProjectSummary> {
    project::list_projects()
        .into_iter()
        .map(|proj| {
            let thumb = if proj.frame_count > 0 {
                fs::read(proj.frame_path(1))
                    .ok()
                    .map(|bytes| format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
            } else {
                None
            };
            ProjectSummary {
                project: proj,
                thumb,
            }
        })
        .collect()
}

#[tauri::command]
pub fn load_project(id: String) -> Result<Project, String> {
    safe_project_id(&id)?;
    let path = project::projects_dir().join(&id).join("project.json");
    project::load(&path).map_err(|e| format!("Could not load project. {e}"))
}

#[tauri::command]
pub fn save_project(project: Project) -> Result<(), String> {
    safe_project_id(&project.id)?;
    project::save(&project).map_err(|e| format!("Could not save project. {e}"))
}

#[tauri::command]
pub fn delete_project(id: String) -> Result<(), String> {
    safe_project_id(&id)?;
    let dir = project::projects_dir().join(&id);
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|e| format!("Could not delete project. {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn load_project_frame(id: String, index: u32) -> Result<String, String> {
    safe_project_id(&id)?;
    let path = project::projects_dir()
        .join(&id)
        .join("frames")
        .join(format!("{index:06}.jpg"));
    let bytes = fs::read(path).map_err(|_| format!("Missing frame {index}."))?;
    Ok(format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub fn load_project_studio(id: String) -> Result<Option<serde_json::Value>, String> {
    safe_project_id(&id)?;
    let path = project::projects_dir().join(&id).join("studio.json");
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let val = serde_json::from_str::<serde_json::Value>(&text).map_err(|e| e.to_string())?;
    Ok(Some(val))
}

#[tauri::command]
pub fn save_project_studio(id: String, studio: serde_json::Value) -> Result<(), String> {
    safe_project_id(&id)?;
    let dir = project::projects_dir().join(&id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(&studio).map_err(|e| e.to_string())?;
    fs::write(dir.join("studio.json"), json).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_project_gif(id: String, path: String) -> Result<(), String> {
    safe_project_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let proj = project::load(&project::projects_dir().join(&id).join("project.json"))
            .map_err(|e| e.to_string())?;
        export::export_gif(&proj, Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn export_project_avi(id: String, path: String) -> Result<(), String> {
    safe_project_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let proj = project::load(&project::projects_dir().join(&id).join("project.json"))
            .map_err(|e| e.to_string())?;
        export::export_avi(&proj, Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn reveal_in_folder(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", target.display()))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = target.parent().unwrap_or(target);
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
