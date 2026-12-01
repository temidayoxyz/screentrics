//! Native Screentrics window. Library JSON and `captures/` stay where they are.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rune::tok::motion;
use rune::{AppSpec, Cx, El, Pixels, ScrollSpec, TextEdit, Tx, col, el, icon, row, text};
use rune_kit::{
    Button, ButtonVariant, Kit, Menu, MenuItem, Placement, SegmentedControl, Switch, TextInput,
    WindowTitlebar,
};
use serde_json::{Value, json};

use crate::capture::{self, Captured, PreviewTarget, SourcePreview};
use crate::export;
use crate::project::{self, Project};
use crate::record::{self, RecState};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Screen {
    Library,
    Editor,
    Reel,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Theme {
    System,
    Light,
    Dark,
}

struct LiveSource {
    target: PreviewTarget,
    label: String,
    detail: String,
    pixels: Pixels,
}

pub struct State {
    theme: Theme,
    screen: Screen,
    sources_open: bool,
    menu_open: bool,
    items: Vec<Value>,
    selected: Option<usize>,
    title: TextEdit,
    notice: String,
    error: String,
    sources: Vec<LiveSource>,
    preview: Option<Pixels>,
    motion: bool,
    record_target: PreviewTarget,
    record_label: String,
    rec: Arc<RecState>,
    recording: bool,
    paused: bool,
    countdown: Option<u8>,
    countdown_at: f64,
    shown_frames: u32,
    recording_id: String,
    projects: Vec<Project>,
    reel: Option<Project>,
    playing: bool,
    playhead: f64,
    last_clock: f64,
    shown_play_frame: u32,
    shown_zoom: f64,
    exporting: Option<Arc<ExportSlot>>,
}

struct ExportSlot {
    done: AtomicBool,
    failed: AtomicBool,
    message: Mutex<String>,
}

fn load() -> State {
    let theme = theme_from_args();
    match capture::load_library() {
        Ok(library) => fresh(theme, library.captures, String::new()),
        Err(error) => fresh(theme, Vec::new(), error),
    }
}

fn fresh(theme: Theme, items: Vec<Value>, error: String) -> State {
    State {
        theme,
        screen: Screen::Library,
        sources_open: false,
        menu_open: false,
        items,
        selected: None,
        title: TextEdit::new(""),
        notice: String::new(),
        error,
        sources: Vec::new(),
        preview: None,
        motion: false,
        record_target: PreviewTarget::Monitor(0),
        record_label: "Primary screen".into(),
        rec: Arc::new(RecState::new()),
        recording: false,
        paused: false,
        countdown: None,
        countdown_at: 0.0,
        shown_frames: 0,
        recording_id: String::new(),
        projects: project::list_projects(),
        reel: None,
        playing: false,
        playhead: 0.0,
        last_clock: 0.0,
        shown_play_frame: 0,
        shown_zoom: 1.0,
        exporting: None,
    }
}

fn theme_from_args() -> Theme {
    let args: Vec<String> = std::env::args().collect();
    args.iter()
        .position(|arg| arg == "--theme")
        .and_then(|index| args.get(index + 1))
        .map(|value| match value.as_str() {
            "dark" => Theme::Dark,
            "light" => Theme::Light,
            _ => Theme::System,
        })
        .unwrap_or(Theme::System)
}

fn is_dark(theme: Theme, cx: &Cx<State>) -> bool {
    match theme {
        Theme::Dark => true,
        Theme::Light => false,
        Theme::System => cx.system_dark(),
    }
}

fn persist(state: &State) {
    if rune::tooling::headless_run().is_some() {
        return;
    }
    let _ = capture::save_library(state.items.clone());
}

fn style_number(doc: &Value, key: &str, fallback: f64) -> f64 {
    doc.get("style")
        .and_then(|style| style.get(key))
        .and_then(|value| value.as_f64())
        .unwrap_or(fallback)
}

fn step_style(state: &mut State, key: &str, delta: f64, min: f64, max: f64) {
    let Some(index) = state.selected else {
        return;
    };
    let Some(doc) = state.items.get_mut(index) else {
        return;
    };
    if !doc.get("style").is_some_and(|style| style.is_object()) {
        doc["style"] = json!({});
    }
    let next = (style_number(doc, key, 0.0) + delta).clamp(min, max);
    doc["style"][key] = json!(next);
    persist(state);
}

fn reset_frame(state: &mut State) {
    let Some(index) = state.selected else {
        return;
    };
    let Some(doc) = state.items.get_mut(index) else {
        return;
    };
    doc["style"]["scale"] = json!(1.0);
    for key in ["focusX", "focusY", "rotateX", "rotateY", "rotateZ"] {
        doc["style"][key] = json!(0.0);
    }
    persist(state);
}

fn open_editor(state: &mut State, index: usize) {
    state.selected = Some(index);
    state.screen = Screen::Editor;
    state.motion = false;
    let title = state.items[index]["title"]
        .as_str()
        .unwrap_or("")
        .to_string();
    state.title = TextEdit::new(&title);
    state.preview = load_preview(state.items[index]["id"].as_str().unwrap_or(""));
}

fn load_preview(id: &str) -> Option<Pixels> {
    let path = capture::app_data_dir()
        .join("captures")
        .join(format!("{id}.png"));
    let image = image::open(path).ok()?.to_rgba8();
    let pixels = Pixels::new();
    pixels.set(image.width(), image.height(), image.into_raw());
    Some(pixels)
}

fn remember(state: &mut State, captured: Captured, title: String) {
    let doc = json!({
        "id": captured.id,
        "title": title,
        "createdAt": now_ms(),
        "width": captured.width,
        "height": captured.height,
        "style": {
            "padding": 64,
            "backgroundMode": "wallpaper",
            "wallpaper": 0,
            "backgroundColor": "#ffffff",
            "backgroundImage": null,
            "blur": 0,
            "noise": 0,
            "borderStyle": 0,
            "radius": 14,
            "borderColor": "#ffffff",
            "thickness": 0,
            "shadowBlur": 36,
            "shadowY": 18,
            "shadowOpacity": 22,
            "scale": 1,
            "focusX": 0,
            "focusY": 0,
            "rotateX": 0,
            "rotateY": 0,
            "rotateZ": 0
        },
        "annotations": [],
        "crop": { "x": 0, "y": 0, "w": 1, "h": 1 },
        "motion": { "duration": 5, "zooms": [], "texts": [], "images": [] }
    });
    state.items.insert(0, doc);
    persist(state);
    open_editor(state, 0);
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

fn view(state: &State, cx: &mut Cx<State>) -> El {
    let dark = is_dark(state.theme, cx);
    let kit = Kit::neutral(dark);
    let theme_tokens = rune::tok::theme(dark);
    let mut layer = Vec::new();
    let page = match state.screen {
        Screen::Library => library(state, &kit, &mut layer),
        Screen::Editor => editor(state, &kit),
        Screen::Reel => reel(state, &kit),
    };
    let body = col()
        .key("body")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .fill(theme_tokens.bg)
        .padding(16.0)
        .gap(12.0)
        .child(page);
    let titlebar = WindowTitlebar::from_insets(cx.chrome_insets(), 1.0)
        .leading(
            text("Screentrics")
                .font(kit.ty.ui_medium)
                .color(kit.c.text_base),
        )
        .trailing(theme_switch(state, &kit))
        .fill(kit.c.bg_deep)
        .build(&kit);
    let window = col()
        .key("window")
        .w_full()
        .h_full()
        .fill(theme_tokens.bg)
        .child(titlebar)
        .child(body)
        .child(status_line(state, &kit));
    rune_kit::root(window, layer)
}

fn theme_switch(state: &State, kit: &Kit) -> El {
    let dark = matches!(state.theme, Theme::Dark);
    Switch::new(dark)
        .label("Dark theme")
        .hide_label()
        .on_toggle(|state: &mut State| {
            state.theme = if matches!(state.theme, Theme::Dark) {
                Theme::Light
            } else {
                Theme::Dark
            };
        })
        .build(kit)
        .key("theme")
}

fn status_line(state: &State, kit: &Kit) -> El {
    let message = if !state.error.is_empty() {
        state.error.clone()
    } else if !state.notice.is_empty() {
        state.notice.clone()
    } else {
        String::new()
    };
    if message.is_empty() {
        return el().key("status").h(0.0);
    }
    text(message)
        .key("status")
        .font(kit.ty.caption())
        .color(if state.error.is_empty() {
            kit.c.text_muted
        } else {
            kit.c.danger.fg
        })
        .wrap()
        .padding(16.0)
}

fn library(state: &State, kit: &Kit, layer: &mut Vec<El>) -> El {
    let mut list = col()
        .key("captures")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(8.0)
        .scroll(ScrollSpec {
            stick_bottom: false,
        });
    if state.items.is_empty() && state.projects.is_empty() {
        list = list.child(
            text("No captures yet. Choose a screen, then record, or capture an area from More.")
                .key("empty")
                .font(kit.ty.body)
                .color(kit.c.text_muted)
                .wrap(),
        );
    }
    for (index, project) in state.projects.iter().enumerate() {
        let title = project.name.clone();
        let seconds = project.duration().round() as u32;
        let detail = format!("{seconds}s · {} frames", project.frame_count);
        list = list.child(project_row(kit, index, title, detail));
    }
    for (index, doc) in state.items.iter().enumerate() {
        let title = doc["title"].as_str().unwrap_or("Untitled").to_string();
        let detail = format!(
            "{} × {}",
            doc["width"].as_u64().unwrap_or(0),
            doc["height"].as_u64().unwrap_or(0)
        );
        list = list.child(capture_row(kit, index, title, detail));
    }
    col()
        .key("library")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(16.0)
        .child(
            text("Library")
                .key("heading")
                .font(kit.ty.ui_medium)
                .color(kit.c.text_base),
        )
        .child(kit.scroll_bar(list))
        .child(capture_bar(state, kit, layer))
}

fn capture_row(kit: &Kit, index: usize, title: String, detail: String) -> El {
    let label = format!("{title}, {detail}");
    row()
        .key(format!("capture-{index}"))
        .role("button")
        .label(label)
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .w_full()
        .min_h(44.0)
        .px(12.0)
        .gap(12.0)
        .center_y()
        .radius(kit.radius.md)
        .fill(kit.c.layer_01)
        .hover(kit.c.hover)
        .on_press(move |state: &mut State| open_editor(state, index))
        .child(
            text(title)
                .font(kit.ty.ui)
                .color(kit.c.text_base)
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
        .child(text(detail).font(kit.ty.caption()).color(kit.c.text_muted))
}

fn capture_bar(state: &State, kit: &Kit, layer: &mut Vec<El>) -> El {
    if state.sources_open {
        let board = rune_kit::popover::raised(kit, source_board(state, kit), kit.radius.lg)
            .modal(true, |state: &mut State| state.sources_open = false);
        layer.push(rune_kit::popover::anchored(
            kit,
            board,
            "screen-trigger",
            Placement::TopStart,
            8.0,
        ));
    }
    let more = Menu::new("more-menu")
        .trigger(
            row()
                .key("more")
                .role("button")
                .label("More")
                .focusable(true)
                .focus_ring(2.0, 2.0, kit.c.border_focus)
                .size(36.0, 36.0)
                .center()
                .radius(18.0)
                .hover(kit.c.hover)
                .on_press(|state: &mut State| {
                    state.menu_open = !state.menu_open;
                    state.sources_open = false;
                })
                .child(text("⋯").font(kit.ty.ui_medium).color(kit.c.text_base)),
        )
        .open(state.menu_open)
        .placement(Placement::TopEnd)
        .min_width(220.0)
        .on_close(|state: &mut State| state.menu_open = false)
        .item(
            MenuItem::new("Area")
                .description("Capture the middle of the primary screen")
                .on_select(|state: &mut State| {
                    state.menu_open = false;
                    capture_area(state);
                }),
        )
        .item(
            MenuItem::new("Captures folder").on_select(|state: &mut State| {
                state.menu_open = false;
                open_captures_folder();
            }),
        )
        .build(kit, layer);
    kit.elevate(
        row()
            .key("capture-bar")
            .role("toolbar")
            .label("Capture")
            .self_center()
            .h(52.0)
            .px(8.0)
            .gap(4.0)
            .center_y()
            .radius(26.0)
            .fill(kit.c.layer_02)
            .child(if state.recording || state.countdown.is_some() {
                record_status(state, kit)
            } else {
                screen_button(state, kit)
            })
            .child(el().w(1.0).h(20.0).fill(kit.c.border_muted))
            .child(if state.recording {
                transport(state, kit)
            } else {
                record_button(state, kit)
            })
            .child(more),
        &kit.elevation.floating,
    )
}

fn screen_button(state: &State, kit: &Kit) -> El {
    let label = state.record_label.clone();
    row()
        .key("screen-trigger")
        .role("button")
        .label("Screen")
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .h(36.0)
        .px(12.0)
        .gap(8.0)
        .center()
        .radius(18.0)
        .fill(kit.c.layer_03)
        .hover(kit.c.hover)
        .on_press(|state: &mut State| toggle_sources(state))
        .child(
            text(label)
                .font(kit.ty.ui)
                .color(kit.c.text_base)
                .max_w(160.0)
                .truncate(),
        )
        .child(icon(kit.glyph.chevron_down, 12.0).color(kit.c.icon_muted))
}

fn record_button(state: &State, kit: &Kit) -> El {
    let label = match state.countdown {
        Some(value) => format!("{value}"),
        None => "Record".into(),
    };
    row()
        .key("record")
        .role("button")
        .label("Record")
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .h(36.0)
        .px(14.0)
        .center()
        .radius(18.0)
        .fill(kit.c.danger.bg)
        .hover(kit.c.hover)
        .on_press(|state: &mut State| {
            if state.countdown.is_some() {
                state.countdown = None;
                state.countdown_at = 0.0;
                state.notice.clear();
                return;
            }
            state.sources_open = false;
            state.menu_open = false;
            state.countdown = Some(3);
            state.countdown_at = 0.0;
            state.notice = "Recording starts in 3.".into();
            state.error.clear();
        })
        .child(text(label).font(kit.ty.ui_medium).color(kit.c.danger.fg))
}

fn record_status(state: &State, kit: &Kit) -> El {
    let label = if state.recording {
        clock_label(state.shown_frames)
    } else if let Some(value) = state.countdown {
        format!("Starting in {value}")
    } else {
        state.record_label.clone()
    };
    text(label)
        .key("record-status")
        .font(kit.ty.mono)
        .color(kit.c.text_base)
        .px(12.0)
}

fn transport(state: &State, kit: &Kit) -> El {
    let pause = if state.paused { "Resume" } else { "Pause" };
    row()
        .gap(4.0)
        .center_y()
        .child(
            row()
                .key("pause")
                .role("button")
                .label(pause)
                .focusable(true)
                .focus_ring(2.0, 2.0, kit.c.border_focus)
                .h(36.0)
                .px(12.0)
                .center()
                .radius(18.0)
                .hover(kit.c.hover)
                .on_press(|state: &mut State| {
                    state.paused = !state.paused;
                    state.rec.pause.store(state.paused, Ordering::SeqCst);
                })
                .child(text(pause).font(kit.ty.ui).color(kit.c.text_base)),
        )
        .child(
            row()
                .key("stop")
                .role("button")
                .label("Stop")
                .focusable(true)
                .focus_ring(2.0, 2.0, kit.c.border_focus)
                .h(36.0)
                .px(12.0)
                .center()
                .radius(18.0)
                .fill(kit.c.danger.bg)
                .hover(kit.c.hover)
                .on_press(finish_into_reel)
                .child(text("Stop").font(kit.ty.ui).color(kit.c.danger.fg)),
        )
}

fn clock_label(frames: u32) -> String {
    let seconds = (frames as f64 / project::FPS).floor() as u32;
    format!("{:02}:{:02}", seconds / 60, seconds % 60)
}

fn toggle_sources(state: &mut State) {
    if state.sources_open {
        state.sources_open = false;
        return;
    }
    state.menu_open = false;
    match capture::source_previews() {
        Ok(previews) => {
            state.sources = previews.into_iter().map(live_source).collect();
            state.sources_open = true;
            state.error.clear();
        }
        Err(error) => state.error = error,
    }
}

fn live_source(preview: SourcePreview) -> LiveSource {
    let pixels = Pixels::new();
    pixels.set(preview.width, preview.height, preview.rgba);
    LiveSource {
        target: preview.target,
        label: preview.label,
        detail: preview.detail,
        pixels,
    }
}

fn source_board(state: &State, kit: &Kit) -> El {
    let screens: Vec<_> = state
        .sources
        .iter()
        .enumerate()
        .filter(|(_, source)| matches!(source.target, PreviewTarget::Monitor(_)))
        .collect();
    let windows: Vec<_> = state
        .sources
        .iter()
        .enumerate()
        .filter(|(_, source)| matches!(source.target, PreviewTarget::Window(_)))
        .collect();
    let mut board = col()
        .key("source-board")
        .w(540.0)
        .max_h(460.0)
        .padding(12.0)
        .gap(12.0)
        .scroll(ScrollSpec {
            stick_bottom: false,
        });
    board = board.child(section_label(kit, "Screens"));
    board = if screens.is_empty() {
        board.child(empty_line(kit, "No screens were found."))
    } else {
        board.child(source_row(kit, &screens))
    };
    board = board.child(section_label(kit, "Windows"));
    if windows.is_empty() {
        board = board.child(empty_line(kit, "No windows were found."));
    } else {
        for chunk in windows.chunks(3) {
            board = board.child(source_row(kit, chunk));
        }
    }
    board
}

fn section_label(kit: &Kit, label: &str) -> El {
    text(label)
        .font(kit.ty.small_medium)
        .color(kit.c.text_faint)
}

fn source_row(kit: &Kit, sources: &[(usize, &LiveSource)]) -> El {
    let mut line = row().gap(12.0);
    for (index, source) in sources {
        line = line.child(source_card(kit, *index, source));
    }
    line
}

fn source_card(kit: &Kit, index: usize, source: &LiveSource) -> El {
    let label = source.label.clone();
    let target = source.target.clone();
    let (image_w, image_h) = source.pixels.size();
    let fit = 96.0 / (image_h as f32).max(1.0);
    let drawn_w = (image_w as f32 * fit).min(160.0);
    let drawn_h = image_h as f32 * fit;
    col()
        .key(format!("source-{index}"))
        .role("button")
        .label(format!("{}, {}", source.label, source.detail))
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .w(168.0)
        .gap(6.0)
        .on_press(move |state: &mut State| choose_source(state, target.clone(), label.clone()))
        .child(
            el().w(168.0)
                .h(96.0)
                .radius(8.0)
                .clip_rounded(8.0)
                .fill(kit.c.layer_03)
                .center()
                .child(
                    el().size(drawn_w, drawn_h)
                        .radius(8.0)
                        .clip_rounded(8.0)
                        .pixels(&source.pixels),
                ),
        )
        .child(
            text(source.label.clone())
                .font(kit.ty.small)
                .color(kit.c.text_base)
                .truncate(),
        )
        .child(
            text(source.detail.clone())
                .font(kit.ty.caption())
                .color(kit.c.text_muted)
                .truncate(),
        )
}

fn choose_source(state: &mut State, target: PreviewTarget, label: String) {
    state.sources_open = false;
    state.record_target = target;
    state.record_label = label;
    state.notice = "That source will be recorded.".into();
    state.error.clear();
}

fn project_row(kit: &Kit, index: usize, title: String, detail: String) -> El {
    let label = format!("{title}, {detail}");
    row()
        .key(format!("project-{index}"))
        .role("button")
        .label(label)
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .w_full()
        .min_h(44.0)
        .px(12.0)
        .gap(12.0)
        .center_y()
        .radius(kit.radius.md)
        .fill(kit.c.layer_02)
        .hover(kit.c.hover)
        .on_press(move |state: &mut State| {
            if let Some(project) = state.projects.get(index).cloned() {
                open_reel(state, project);
            }
        })
        .child(
            text(title)
                .font(kit.ty.ui)
                .color(kit.c.text_base)
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
        .child(text(detail).font(kit.ty.caption()).color(kit.c.text_muted))
}

fn capture_area(state: &mut State) {
    match capture::capture_region_blocking(0.25, 0.25, 0.5, 0.5) {
        Ok(captured) => {
            state.notice = "Saved the area.".into();
            state.error.clear();
            remember(state, captured, "Area".into());
        }
        Err(error) => state.error = error,
    }
}

fn open_captures_folder() {
    let dir = capture::app_data_dir().join("captures");
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(windows)]
    let mut command = std::process::Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    let _ = command.arg(dir).spawn();
}

fn empty_line(kit: &Kit, message: &str) -> El {
    text(message)
        .key("empty")
        .font(kit.ty.body)
        .color(kit.c.text_muted)
        .wrap()
}

fn editor(state: &State, kit: &Kit) -> El {
    let doc = state.selected.and_then(|index| state.items.get(index));
    row()
        .key("editor")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(16.0)
        .child(stage(state, kit, doc).grow(1.0).shrink().min_w(0.0))
        .child(
            inspector(state, kit, doc)
                .w(280.0)
                .max_w(280.0)
                .shrink()
                .min_w(0.0),
        )
}

fn stage(state: &State, kit: &Kit, doc: Option<&Value>) -> El {
    let mut column = col()
        .key("stage")
        .grow(1.0)
        .min_w(0.0)
        .min_h(0.0)
        .gap(12.0)
        .child(editor_toolbar(kit, state.motion));
    column = column.child(match (doc, state.preview.as_ref()) {
        (Some(doc), Some(pixels)) => wallpaper(kit, doc, pixels),
        (Some(_), None) => empty_line(kit, "This capture's image is missing."),
        (None, _) => empty_line(kit, "Open a capture from the library to edit it."),
    });
    if state.motion {
        column = column.child(motion_note(kit, doc));
    }
    column
}

fn editor_toolbar(kit: &Kit, motion_on: bool) -> El {
    row()
        .key("editor-tools")
        .role("toolbar")
        .w_full()
        .gap(8.0)
        .center_y()
        .child(
            Button::new("Library")
                .variant(ButtonVariant::Ghost)
                .on_press(|state: &mut State| {
                    state.screen = Screen::Library;
                    state.preview = None;
                })
                .build(kit)
                .key("back"),
        )
        .child(
            SegmentedControl::new(&["Still", "Motion"], Some(if motion_on { 1 } else { 0 }))
                .label("Editor mode")
                .fit()
                .on_pick(|state: &mut State, index, _| state.motion = index == 1)
                .build(kit)
                .key("mode"),
        )
}

fn wallpaper(kit: &Kit, doc: &Value, pixels: &Pixels) -> El {
    let scale = style_number(doc, "scale", 1.0).clamp(1.0, 3.0) as f32;
    let focus_x = style_number(doc, "focusX", 0.0).clamp(-100.0, 100.0) as f32;
    let focus_y = style_number(doc, "focusY", 0.0).clamp(-100.0, 100.0) as f32;
    let rotate_z = style_number(doc, "rotateZ", 0.0).clamp(-60.0, 60.0);
    let radius = style_number(doc, "radius", 14.0).clamp(0.0, 64.0) as f32;
    let (image_w, image_h) = pixels.size();
    let fit = 280.0 / (image_w.max(image_h) as f32).max(1.0);
    let base_w = image_w as f32 * fit;
    let base_h = image_h as f32 * fit;
    let shot_w = base_w * scale;
    let shot_h = base_h * scale;
    let shift_x = focus_x / 100.0 * base_w * 0.75;
    let shift_y = focus_y / 100.0 * base_h * 0.75;
    let origin_x = (base_w - shot_w) / 2.0 + shift_x;
    let origin_y = (base_h - shot_h) / 2.0 + shift_y;
    el().key("wallpaper")
        .role("img")
        .label("Capture on wallpaper")
        .size(base_w + 48.0, base_h + 48.0)
        .self_center()
        .radius(radius)
        .clip_rounded(radius)
        .fill(kit.c.layer_02)
        .child(
            el().key("shot")
                .size(shot_w, shot_h)
                .absolute(24.0 + origin_x, 24.0 + origin_y)
                .radius(radius)
                .clip_rounded(radius)
                .rotate(rotate_z.to_radians() as f32)
                .motion(motion::SNAPPY)
                .pixels(pixels),
        )
}

fn motion_note(kit: &Kit, doc: Option<&Value>) -> El {
    let (zooms, texts, images, duration) = doc
        .map(|doc| {
            let motion = &doc["motion"];
            (
                motion["zooms"]
                    .as_array()
                    .map(|items| items.len())
                    .unwrap_or(0),
                motion["texts"]
                    .as_array()
                    .map(|items| items.len())
                    .unwrap_or(0),
                motion["images"]
                    .as_array()
                    .map(|items| items.len())
                    .unwrap_or(0),
                motion["duration"].as_f64().unwrap_or(5.0),
            )
        })
        .unwrap_or((0, 0, 0, 5.0));
    text(format!(
        "Motion {duration:.1}s · {zooms} zooms · {texts} captions · {images} images. WebM export needs a video encoder Rune does not ship."
    ))
    .key("motion-summary")
    .font(kit.ty.caption())
    .color(kit.c.text_muted)
    .wrap()
}

fn inspector(state: &State, kit: &Kit, doc: Option<&Value>) -> El {
    let mut column = col()
        .key("inspector")
        .role("complementary")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(12.0)
        .scroll(ScrollSpec {
            stick_bottom: false,
        })
        .child(
            text("Inspector")
                .font(kit.ty.ui_medium)
                .color(kit.c.text_base),
        )
        .child(
            TextInput::new(&state.title)
                .label("Title")
                .placeholder("Title")
                .width(None)
                .disabled(doc.is_none())
                .on_edit(|state: &mut State| &mut state.title)
                .on_change(|state: &mut State, _| {
                    let Some(index) = state.selected else {
                        return;
                    };
                    if let Some(doc) = state.items.get_mut(index) {
                        doc["title"] = json!(state.title.text);
                        persist(state);
                    }
                })
                .build(kit),
        );
    if let Some(doc) = doc {
        column = column
            .child(slider(
                kit,
                "scale",
                "Scale",
                style_number(doc, "scale", 1.0),
                1.0,
                3.0,
                0.1,
            ))
            .child(slider(
                kit,
                "focusX",
                "Position X",
                style_number(doc, "focusX", 0.0),
                -100.0,
                100.0,
                5.0,
            ))
            .child(slider(
                kit,
                "focusY",
                "Position Y",
                style_number(doc, "focusY", 0.0),
                -100.0,
                100.0,
                5.0,
            ))
            .child(slider(
                kit,
                "rotateX",
                "Rotate X",
                style_number(doc, "rotateX", 0.0),
                -60.0,
                60.0,
                2.0,
            ))
            .child(slider(
                kit,
                "rotateY",
                "Rotate Y",
                style_number(doc, "rotateY", 0.0),
                -60.0,
                60.0,
                2.0,
            ))
            .child(slider(
                kit,
                "rotateZ",
                "Rotate Z",
                style_number(doc, "rotateZ", 0.0),
                -60.0,
                60.0,
                2.0,
            ))
            .child(
                Button::new("Reset frame")
                    .variant(ButtonVariant::Ghost)
                    .on_press(reset_frame)
                    .build(kit)
                    .key("reset-frame"),
            )
            .child(
                Button::new("Export PNG")
                    .variant(ButtonVariant::Contrast)
                    .on_press(|state: &mut State| export_png(state))
                    .build(kit)
                    .key("export-png"),
            )
            .child(
                text(format!(
                    "{} marks stay in the document.",
                    doc["annotations"]
                        .as_array()
                        .map(|items| items.len())
                        .unwrap_or(0)
                ))
                .font(kit.ty.caption())
                .color(kit.c.text_muted)
                .wrap(),
            );
    }
    kit.scroll_bar(column)
}

fn slider(kit: &Kit, key: &str, label: &str, value: f64, min: f64, max: f64, step: f64) -> El {
    let fraction = ((value - min) / (max - min)).clamp(0.0, 1.0) as f32;
    let key_owned = key.to_string();
    row()
        .key(key)
        .role("slider")
        .label(label)
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .w_full()
        .min_h(32.0)
        .gap(8.0)
        .center_y()
        .range_value(value, min, max)
        .range_step(step)
        .on_step(move |state: &mut State, steps: i32, _| {
            step_style(state, &key_owned, step * f64::from(steps), min, max);
        })
        .child(
            text(label)
                .font(kit.ty.small)
                .color(kit.c.text_muted)
                .w(88.0),
        )
        .child(
            el().key("track")
                .grow(1.0)
                .h(4.0)
                .radius(2.0)
                .fill(kit.c.layer_03)
                .child(
                    el().h(4.0)
                        .w(120.0 * fraction)
                        .radius(2.0)
                        .fill(kit.c.bg_accent)
                        .motion(motion::SNAPPY),
                ),
        )
        .child(
            text(format!("{value:.1}"))
                .font(kit.ty.mono)
                .color(kit.c.text_base)
                .w(48.0),
        )
}

fn export_png(state: &mut State) {
    let Some(index) = state.selected else {
        return;
    };
    let id = state.items[index]["id"].as_str().unwrap_or("").to_string();
    let title = state.items[index]["title"]
        .as_str()
        .unwrap_or("capture")
        .to_string();
    let Some(path) = capture::pick_save_path(title, "png".into()) else {
        return;
    };
    let source = capture::app_data_dir()
        .join("captures")
        .join(format!("{id}.png"));
    match std::fs::copy(source, path) {
        Ok(_) => {
            state.notice = "Exported the PNG.".into();
            state.error.clear();
        }
        Err(error) => state.error = error.to_string(),
    }
}

fn reel(state: &State, kit: &Kit) -> El {
    let Some(project) = &state.reel else {
        return text("No recording is open.")
            .key("empty")
            .font(kit.ty.body)
            .color(kit.c.text_muted);
    };
    let preview = match &state.preview {
        Some(pixels) => {
            let (width, height) = pixels.size();
            let fit = 420.0 / (height as f32).max(1.0);
            let drawn_w = (width as f32 * fit).min(760.0);
            let drawn_h = height as f32 * (drawn_w / (width as f32).max(1.0));
            el().key("preview")
                .w_full()
                .h(440.0)
                .radius(12.0)
                .clip_rounded(12.0)
                .fill(kit.c.bg_deep)
                .center()
                .child(el().size(drawn_w, drawn_h).pixels(pixels))
        }
        None => text("This frame could not be read.")
            .key("preview")
            .font(kit.ty.body)
            .color(kit.c.text_muted),
    };
    let play = if state.playing {
        "Pause playback"
    } else {
        "Play"
    };
    let position = format!("{:.1}s / {:.1}s", state.playhead, project.duration());
    col()
        .key("reel")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(12.0)
        .child(
            row()
                .w_full()
                .center_y()
                .gap(12.0)
                .child(
                    Button::new("Library")
                        .variant(ButtonVariant::Ghost)
                        .on_press(|state: &mut State| {
                            state.playing = false;
                            state.screen = Screen::Library;
                            state.projects = project::list_projects();
                        })
                        .build(kit)
                        .key("back"),
                )
                .child(text(project.name.clone()).font(kit.ty.ui_medium).color(kit.c.text_base).truncate()),
        )
        .child(preview)
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(
                    Button::new(play)
                        .variant(ButtonVariant::Contrast)
                        .on_press(|state: &mut State| state.playing = !state.playing)
                        .build(kit)
                        .key("play"),
                )
                .child(text(position).font(kit.ty.mono).color(kit.c.text_muted)),
        )
        .child(reel_slider(kit, "playhead", "Position", state.playhead, 0.0, project.duration().max(0.1), 0.1))
        .child(reel_slider(kit, "trim-start", "Trim start", project.trim_start, 0.0, project.duration().max(0.1), 0.1))
        .child(reel_slider(kit, "trim-end", "Trim end", project.end(), 0.0, project.duration().max(0.1), 0.1))
        .child(reel_slider(kit, "zoom", "Zoom", project.zoom, 1.0, 2.0, 0.1))
        .child(
            row()
                .gap(8.0)
                .child(
                    Button::new("Export GIF")
                        .variant(ButtonVariant::Submit)
                        .on_press(|state: &mut State| export_recording(state, true))
                        .build(kit)
                        .key("export-gif"),
                )
                .child(
                    Button::new("Export AVI")
                        .variant(ButtonVariant::Contrast)
                        .on_press(|state: &mut State| export_recording(state, false))
                        .build(kit)
                        .key("export-avi"),
                ),
        )
        .child(
            text("Zoom crops the center. The cursor dot is the recorded pointer. Export is GIF or MJPEG AVI, not H.264.")
                .font(kit.ty.caption())
                .color(kit.c.text_muted)
                .wrap(),
        )
}

fn reel_slider(kit: &Kit, key: &str, label: &str, value: f64, min: f64, max: f64, step: f64) -> El {
    let fraction = ((value - min) / (max - min)).clamp(0.0, 1.0) as f32;
    let key_owned = key.to_string();
    row()
        .key(key)
        .role("slider")
        .label(label)
        .focusable(true)
        .focus_ring(2.0, 2.0, kit.c.border_focus)
        .w_full()
        .min_h(32.0)
        .gap(8.0)
        .center_y()
        .range_value(value, min, max)
        .range_step(step)
        .on_step(move |state: &mut State, steps: i32, _| {
            apply_reel(state, &key_owned, step * f64::from(steps));
        })
        .child(
            text(label)
                .font(kit.ty.small)
                .color(kit.c.text_muted)
                .w(88.0),
        )
        .child(
            el().grow(1.0)
                .h(4.0)
                .radius(2.0)
                .fill(kit.c.layer_03)
                .child(
                    el().h(4.0)
                        .w(160.0 * fraction)
                        .radius(2.0)
                        .fill(kit.c.bg_accent),
                ),
        )
        .child(
            text(format!("{value:.1}"))
                .font(kit.ty.mono)
                .color(kit.c.text_base)
                .w(48.0),
        )
}

fn apply_reel(state: &mut State, key: &str, delta: f64) {
    let Some(duration) = state.reel.as_ref().map(|project| project.duration()) else {
        return;
    };
    match key {
        "playhead" => {
            state.playhead = (state.playhead + delta).clamp(0.0, duration);
            state.playing = false;
        }
        "trim-start" => {
            if let Some(project) = &mut state.reel {
                project.trim_start = (project.trim_start + delta).clamp(0.0, duration);
                if project.trim_end < project.trim_start {
                    project.trim_end = project.trim_start;
                }
                state.playhead = project.trim_start;
                let _ = project::save(project);
            }
        }
        "trim-end" => {
            if let Some(project) = &mut state.reel {
                let start = project.trim_start;
                project.trim_end = (project.trim_end + delta).clamp(start, duration);
                let _ = project::save(project);
            }
        }
        "zoom" => {
            if let Some(project) = &mut state.reel {
                project.zoom = (project.zoom + delta).clamp(1.0, 2.0);
                let _ = project::save(project);
            }
            state.shown_play_frame = 0;
        }
        _ => {}
    }
    show_frame(state);
}

fn open_reel(state: &mut State, project: Project) {
    state.playhead = project.trim_start;
    state.playing = false;
    state.screen = Screen::Reel;
    state.shown_play_frame = 0;
    state.shown_zoom = -1.0;
    state.reel = Some(project);
    show_frame(state);
}

fn show_frame(state: &mut State) {
    let Some(project) = state.reel.clone() else {
        return;
    };
    let index = project.frame_at(state.playhead);
    if state.shown_play_frame == index
        && (state.shown_zoom - project.zoom).abs() < 0.001
        && state.preview.is_some()
    {
        return;
    }
    let Ok(image) = image::open(project.frame_path(index)) else {
        state.error = format!("Missing frame {index}.");
        return;
    };
    let rgba = export::present(
        &image.to_rgba8(),
        export::cursor_of(&project, index),
        project.zoom,
    );
    let pixels = Pixels::new();
    pixels.set(rgba.width(), rgba.height(), rgba.into_raw());
    state.preview = Some(pixels);
    state.shown_play_frame = index;
    state.shown_zoom = project.zoom;
    state.error.clear();
}

fn begin_recording(state: &mut State) {
    if rune::tooling::headless_run().is_some() {
        state.error = "Recording stays off during headless checks.".into();
        return;
    }
    let id = format!("{now:x}", now = now_ms());
    match project::create(
        id.clone(),
        format!("Recording {}", state.record_label),
        &state.record_target,
    ) {
        Ok(project) => {
            state.recording_id = id;
            state.recording = true;
            state.paused = false;
            state.shown_frames = 0;
            state.notice = "Recording.".into();
            state.error.clear();
            record::start_on(project, state.record_target.clone(), &state.rec);
        }
        Err(error) => state.error = error.to_string(),
    }
}

fn finish_into_reel(state: &mut State) {
    record::finish(&state.rec);
    state.recording = false;
    state.paused = false;
    state.countdown = None;
    let path = project::projects_dir()
        .join(&state.recording_id)
        .join("project.json");
    match project::load(&path) {
        Ok(project) if project.frame_count > 0 => {
            state.projects = project::list_projects();
            state.notice = "Recording saved.".into();
            state.error.clear();
            open_reel(state, project);
        }
        Ok(_) => state.error = "The recording had no frames.".into(),
        Err(error) => state.error = error.to_string(),
    }
}

fn export_recording(state: &mut State, gif: bool) {
    let Some(project) = state.reel.clone() else {
        return;
    };
    let extension = if gif { "gif" } else { "avi" };
    if state.exporting.is_some() {
        state.notice = "An export is already running.".into();
        return;
    }
    let Some(path) = capture::pick_save_path(project.name.clone(), extension.into()) else {
        return;
    };
    let slot = Arc::new(ExportSlot {
        done: AtomicBool::new(false),
        failed: AtomicBool::new(false),
        message: Mutex::new(String::new()),
    });
    state.exporting = Some(Arc::clone(&slot));
    state.notice = "Exporting…".into();
    state.error.clear();
    std::thread::spawn(move || {
        let result = if gif {
            export::export_gif(&project, std::path::Path::new(&path))
        } else {
            export::export_avi(&project, std::path::Path::new(&path))
        };
        let mut message = slot
            .message
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        match result {
            Ok(()) => *message = format!("Exported {path}."),
            Err(error) => {
                slot.failed.store(true, Ordering::SeqCst);
                *message = error;
            }
        }
        slot.done.store(true, Ordering::SeqCst);
    });
}

fn poll(state: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if state.last_clock == 0.0 {
        state.last_clock = clock;
    }
    let dt = (clock - state.last_clock).clamp(0.0, 0.5);
    state.last_clock = clock;
    if state.countdown.is_some() {
        if state.countdown_at == 0.0 {
            state.countdown_at = clock + 1.0;
        }
        if clock >= state.countdown_at {
            let left = state.countdown.unwrap_or(1);
            if left <= 1 {
                state.countdown = None;
                state.countdown_at = 0.0;
                begin_recording(state);
            } else {
                let next = left - 1;
                state.countdown = Some(next);
                state.countdown_at = clock + 1.0;
                state.notice = format!("Recording starts in {next}.");
            }
            changed = true;
        }
        tx.wake_after(Duration::from_millis(40));
    }
    if state.recording {
        let frames = state.rec.frames.load(Ordering::SeqCst);
        if frames != state.shown_frames {
            state.shown_frames = frames;
            changed = true;
        }
        if let Ok(error) = state.rec.error.lock()
            && !error.is_empty()
            && state.error != *error
        {
            state.error = error.clone();
            changed = true;
        }
        if !state.rec.running.load(Ordering::SeqCst) {
            finish_into_reel(state);
            changed = true;
        } else {
            tx.wake_after(Duration::from_millis(80));
        }
    }
    if state
        .exporting
        .as_ref()
        .is_some_and(|slot| slot.done.load(Ordering::SeqCst))
    {
        let slot = state.exporting.take().expect("export slot");
        let message = slot
            .message
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        if slot.failed.load(Ordering::SeqCst) {
            state.error = message;
            state.notice.clear();
        } else {
            state.notice = message;
            state.error.clear();
        }
        changed = true;
    } else if state.exporting.is_some() {
        tx.wake_after(Duration::from_millis(120));
    }
    if state.playing {
        let end = state
            .reel
            .as_ref()
            .map(|project| project.end())
            .unwrap_or(0.0);
        let start = state
            .reel
            .as_ref()
            .map(|project| project.trim_start)
            .unwrap_or(0.0);
        state.playhead = (state.playhead + dt).clamp(start, end);
        if state.playhead >= end - 0.001 {
            state.playing = false;
        }
        let before = state.shown_play_frame;
        show_frame(state);
        if state.shown_play_frame != before || state.playing {
            changed = true;
        }
        tx.wake_after(Duration::from_millis(60));
    }
    changed
}

pub fn run() {
    rune::run(AppSpec {
        poll: Some(poll),
        scenes: &[
            ("editor", |state: &mut State| {
                if state.items.is_empty() {
                    state.screen = Screen::Editor;
                } else {
                    open_editor(state, state.selected.unwrap_or(0));
                }
            }),
            ("dark", |state| state.theme = Theme::Dark),
            ("light", |state| state.theme = Theme::Light),
        ],
        ..AppSpec::new("Screentrics", (1100.0, 720.0), load, view)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    #[test]
    fn library_names_every_control() {
        let env = Env {
            system_dark: false,
            scale: 2.0,
        };
        let mut runtime = Runtime::new(load(), view, (1100.0, 720.0), env);
        runtime.frame(0.0);
        let tree = runtime.accessibility_json().to_string();
        for name in ["Dark theme", "Screen", "More", "Library"] {
            assert!(tree.contains(name), "missing {name} in {tree}");
        }
    }

    #[test]
    fn editor_scene_keeps_a_logical_focus_order() {
        let env = Env {
            system_dark: true,
            scale: 1.0,
        };
        let mut state = load();
        state.screen = Screen::Editor;
        let mut runtime = Runtime::new(state, view, (480.0, 640.0), env);
        runtime.frame(0.0);
        let tree = runtime.accessibility_json().to_string();
        for name in ["Library", "Editor mode", "Title"] {
            assert!(tree.contains(name), "missing {name}");
        }
        assert!(tree.find("Library").unwrap() < tree.find("Title").unwrap());
    }
}
