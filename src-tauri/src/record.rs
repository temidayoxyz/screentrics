//! Display and window recording. Frames are JPEGs on disk; the UI thread only reads counters.

use std::io::Cursor;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use image::codecs::jpeg::JpegEncoder;
use image::{ExtendedColorType, RgbaImage};
use xcap::{Monitor, Window};

use crate::capture::PreviewTarget;
use crate::project::{self, Project};

pub struct RecState {
    pub stop: AtomicBool,
    pub pause: AtomicBool,
    pub frames: AtomicU32,
    pub running: AtomicBool,
    pub error: Mutex<String>,
    pub handle: Mutex<Option<JoinHandle<()>>>,
}

impl RecState {
    pub fn new() -> Self {
        Self {
            stop: AtomicBool::new(false),
            pause: AtomicBool::new(false),
            frames: AtomicU32::new(0),
            running: AtomicBool::new(false),
            error: Mutex::new(String::new()),
            handle: Mutex::new(None),
        }
    }
}

pub fn start_on(project: Project, target: PreviewTarget, state: &Arc<RecState>) {
    state.stop.store(false, Ordering::SeqCst);
    state.pause.store(false, Ordering::SeqCst);
    state.frames.store(0, Ordering::SeqCst);
    state.running.store(true, Ordering::SeqCst);
    if let Ok(mut error) = state.error.lock() {
        error.clear();
    }
    let shared = Arc::clone(state);
    let handle = thread::spawn(move || record_loop(project, target, shared));
    if let Ok(mut slot) = state.handle.lock() {
        *slot = Some(handle);
    }
}

pub fn finish(state: &RecState) {
    state.stop.store(true, Ordering::SeqCst);
    if let Ok(mut slot) = state.handle.lock()
        && let Some(handle) = slot.take()
    {
        let _ = handle.join();
    }
}

fn record_loop(mut project: Project, target: PreviewTarget, state: Arc<RecState>) {
    let mut cursors = Vec::new();
    let mut count = 0u32;
    while !state.stop.load(Ordering::SeqCst) {
        if state.pause.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(40));
            continue;
        }
        let started = Instant::now();
        match grab(&target) {
            Ok((image, cursor)) => {
                if project.width == 0 {
                    project.width = image.width();
                    project.height = image.height();
                }
                count += 1;
                if let Err(error) = write_jpeg(&project.frame_path(count), &image) {
                    if let Ok(mut slot) = state.error.lock() {
                        *slot = error;
                    }
                    break;
                }
                cursors.push(cursor);
                state.frames.store(count, Ordering::SeqCst);
            }
            Err(error) => {
                if let Ok(mut slot) = state.error.lock() {
                    *slot = error;
                }
                break;
            }
        }
        let budget = Duration::from_millis((1000.0 / project::FPS) as u64);
        let spent = started.elapsed();
        if spent < budget {
            thread::sleep(budget - spent);
        }
    }
    project.frame_count = count;
    project.cursor = cursors;
    project.trim_end = project.duration();
    if let Err(error) = project::save(&project)
        && let Ok(mut slot) = state.error.lock()
    {
        *slot = error.to_string();
    }
    state.running.store(false, Ordering::SeqCst);
}

fn grab(target: &PreviewTarget) -> Result<(RgbaImage, [f32; 2]), String> {
    match target {
        PreviewTarget::Monitor(index) => {
            let monitors = Monitor::all().map_err(|error| error.to_string())?;
            let monitor = monitors
                .get(*index)
                .ok_or("That screen is no longer available.")?;
            let image = monitor
                .capture_image()
                .map_err(|error| format!("Could not record the screen. {error}"))?;
            let origin_x = monitor.x().unwrap_or(0);
            let origin_y = monitor.y().unwrap_or(0);
            let width = monitor.width().unwrap_or(1).max(1) as f32;
            let height = monitor.height().unwrap_or(1).max(1) as f32;
            let [x, y] = cursor_pos();
            let point = [
                ((x - origin_x) as f32 / width).clamp(0.0, 1.0),
                ((y - origin_y) as f32 / height).clamp(0.0, 1.0),
            ];
            Ok((fit(image, 1280), point))
        }
        PreviewTarget::Window(id) => {
            let windows = Window::all().map_err(|error| error.to_string())?;
            let window = windows
                .into_iter()
                .find(|window| {
                    window
                        .id()
                        .map(|value| value.to_string())
                        .unwrap_or_default()
                        == *id
                })
                .ok_or("That window is no longer open.")?;
            let image = window
                .capture_image()
                .map_err(|error| format!("Could not record that window. {error}"))?;
            let origin_x = window.x().unwrap_or(0);
            let origin_y = window.y().unwrap_or(0);
            let width = window.width().unwrap_or(1).max(1) as f32;
            let height = window.height().unwrap_or(1).max(1) as f32;
            let [x, y] = cursor_pos();
            let point = [
                ((x - origin_x) as f32 / width).clamp(0.0, 1.0),
                ((y - origin_y) as f32 / height).clamp(0.0, 1.0),
            ];
            Ok((fit(image, 1280), point))
        }
        PreviewTarget::Region { nx, ny, nw, nh } => {
            let (monitor, mon_x, mon_y, rx, ry, rw, rh) =
                crate::capture::capture_region_bounds(*nx, *ny, *nw, *nh)?;
            let image = monitor
                .capture_region(rx, ry, rw, rh)
                .map_err(|error| format!("Could not record that area. {error}"))?;
            let [cx, cy] = cursor_pos();
            let origin_x = mon_x + rx as i32;
            let origin_y = mon_y + ry as i32;
            let point = [
                ((cx - origin_x) as f32 / rw.max(1) as f32).clamp(0.0, 1.0),
                ((cy - origin_y) as f32 / rh.max(1) as f32).clamp(0.0, 1.0),
            ];
            Ok((fit(image, 1280), point))
        }
    }
}

fn fit(image: RgbaImage, max_edge: u32) -> RgbaImage {
    let longest = image.width().max(image.height()).max(1);
    if longest <= max_edge {
        return image;
    }
    let scale = max_edge as f32 / longest as f32;
    let width = ((image.width() as f32) * scale).round().max(2.0) as u32;
    let height = ((image.height() as f32) * scale).round().max(2.0) as u32;
    image::imageops::resize(&image, width, height, image::imageops::FilterType::Triangle)
}

pub fn write_jpeg(path: &std::path::Path, image: &RgbaImage) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let rgb = image::DynamicImage::ImageRgba8(image.clone()).into_rgb8();
    let mut bytes = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(Cursor::new(&mut bytes), 72);
    encoder
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            ExtendedColorType::Rgb8,
        )
        .map_err(|error| error.to_string())?;
    std::fs::write(path, bytes).map_err(|error| error.to_string())
}

#[cfg(windows)]
fn cursor_pos() -> [i32; 2] {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    unsafe extern "system" {
        fn GetCursorPos(point: *mut Point) -> i32;
    }
    let mut point = Point { x: 0, y: 0 };
    unsafe {
        GetCursorPos(&mut point);
    }
    [point.x, point.y]
}

#[cfg(not(windows))]
fn cursor_pos() -> [i32; 2] {
    [0, 0]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_short_recording_becomes_a_gif() {
        let id = format!("probe{:x}", std::process::id());
        let dir = project::projects_dir().join(&id);
        let project = project::create(id, "probe".into(), &PreviewTarget::Monitor(0)).unwrap();
        let state = Arc::new(RecState::new());
        start_on(project.clone(), PreviewTarget::Monitor(0), &state);
        thread::sleep(Duration::from_millis(1500));
        finish(&state);
        let loaded = project::load(&dir.join("project.json")).unwrap();
        assert!(loaded.frame_count >= 1, "recording produced no frames");
        assert_eq!(loaded.cursor.len(), loaded.frame_count as usize);
        let gif = std::env::temp_dir().join(format!("screentrics-{}.gif", loaded.id));
        crate::export::export_gif(&loaded, &gif).unwrap();
        let bytes = std::fs::read(&gif).unwrap();
        assert_eq!(&bytes[..3], b"GIF");
        let _ = std::fs::remove_file(gif);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn one_live_display_frame_is_a_picture() {
        let (image, point) = grab(&PreviewTarget::Monitor(0)).expect("primary display");
        assert!(image.width() >= 2 && image.height() >= 2);
        assert!((0.0..=1.0).contains(&point[0]) && (0.0..=1.0).contains(&point[1]));
        assert!(image.width() <= 1280 && image.height() <= 1280);
    }

    #[test]
    fn a_frame_is_a_jpeg_on_disk() {
        let dir = std::env::temp_dir().join(format!("screentrics-frame-{}", std::process::id()));
        let path = dir.join("000001.jpg");
        let image = RgbaImage::from_pixel(4, 4, image::Rgba([20, 40, 60, 255]));
        write_jpeg(&path, &image).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[..2], &[0xFF, 0xD8]);
        let _ = std::fs::remove_dir_all(dir);
    }
}
