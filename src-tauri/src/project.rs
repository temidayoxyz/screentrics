//! Versioned recording projects. Frames stay on disk; this file is the edit.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::capture::{self, PreviewTarget};

pub const VERSION: u32 = 1;
pub const FPS: f64 = 10.0;

#[derive(Clone, Serialize, Deserialize)]
pub struct Project {
    pub version: u32,
    pub id: String,
    pub name: String,
    pub created_at: u64,
    pub fps: f64,
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    pub trim_start: f64,
    pub trim_end: f64,
    pub zoom: f64,
    pub source: String,
    pub cursor: Vec<[f32; 2]>,
}

impl Project {
    pub fn dir(&self) -> PathBuf {
        projects_dir().join(&self.id)
    }

    pub fn frame_path(&self, index: u32) -> PathBuf {
        self.dir().join("frames").join(format!("{index:06}.jpg"))
    }

    pub fn duration(&self) -> f64 {
        if self.frame_count == 0 {
            0.0
        } else {
            self.frame_count as f64 / self.fps
        }
    }

    pub fn end(&self) -> f64 {
        if self.trim_end <= self.trim_start {
            self.duration()
        } else {
            self.trim_end.min(self.duration())
        }
    }

    pub fn frame_at(&self, seconds: f64) -> u32 {
        if self.frame_count == 0 {
            return 0;
        }
        let index = (seconds.max(0.0) * self.fps).floor() as u32;
        index.clamp(0, self.frame_count - 1) + 1
    }

    pub fn range(&self) -> (u32, u32) {
        let start = self.frame_at(self.trim_start);
        let end = self.frame_at(self.end().max(self.trim_start));
        (start, end.max(start))
    }
}

pub fn projects_dir() -> PathBuf {
    capture::app_data_dir().join("projects")
}

pub fn list_projects() -> Vec<Project> {
    let Ok(entries) = fs::read_dir(projects_dir()) else {
        return Vec::new();
    };
    let mut projects = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path().join("project.json");
        if let Ok(project) = load(&path) {
            projects.push(project);
        }
    }
    projects.sort_by_key(|project| std::cmp::Reverse(project.created_at));
    projects
}

pub fn create(id: String, name: String, source: &PreviewTarget) -> std::io::Result<Project> {
    let project = Project {
        version: VERSION,
        id,
        name,
        created_at: now_secs(),
        fps: FPS,
        width: 0,
        height: 0,
        frame_count: 0,
        trim_start: 0.0,
        trim_end: 0.0,
        zoom: 1.0,
        source: match source {
            PreviewTarget::Monitor(index) => format!("monitor:{index}"),
            PreviewTarget::Window(id) => format!("window:{id}"),
            PreviewTarget::Region { nx, ny, nw, nh } => {
                format!("region:{nx:.4},{ny:.4},{nw:.4},{nh:.4}")
            }
        },
        cursor: Vec::new(),
    };
    fs::create_dir_all(project.dir().join("frames"))?;
    save(&project)?;
    Ok(project)
}

pub fn save(project: &Project) -> std::io::Result<()> {
    fs::create_dir_all(project.dir())?;
    let json = serde_json::to_string_pretty(project).map_err(std::io::Error::other)?;
    fs::write(project.dir().join("project.json"), json)
}

pub fn load(path: &Path) -> std::io::Result<Project> {
    let text = fs::read_to_string(path)?;
    serde_json::from_str(&text).map_err(std::io::Error::other)
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trim_range_uses_time_not_pixels() {
        let project = Project {
            version: 1,
            id: "t".into(),
            name: "t".into(),
            created_at: 0,
            fps: 10.0,
            width: 100,
            height: 50,
            frame_count: 30,
            trim_start: 0.5,
            trim_end: 2.0,
            zoom: 1.0,
            source: "monitor:0".into(),
            cursor: Vec::new(),
        };
        assert_eq!(project.duration(), 3.0);
        assert_eq!(project.frame_at(0.5), 6);
        assert_eq!(project.range(), (6, 21));
    }
}
