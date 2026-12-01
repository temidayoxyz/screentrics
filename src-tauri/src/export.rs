//! Export the trimmed frames. GIF is paletted. Video is MJPEG in an AVI container,
//! which plays without a separate H.264 encoder.

use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;

use image::RgbaImage;

use crate::project::Project;

pub fn export_gif(project: &Project, path: &Path) -> Result<(), String> {
    let (start, end) = project.range();
    let first = load_frame(project, start)?;
    let width = 480u32.min(first.width()).max(2);
    let height = ((first.height() as f32) * (width as f32 / first.width() as f32))
        .round()
        .max(2.0) as u32;
    let mut file = File::create(path).map_err(|error| error.to_string())?;
    let mut encoder = gif::Encoder::new(&mut file, width as u16, height as u16, &[])
        .map_err(|error| error.to_string())?;
    encoder
        .set_repeat(gif::Repeat::Infinite)
        .map_err(|error| error.to_string())?;
    for index in start..=end {
        let frame = present(
            &load_frame(project, index)?,
            cursor_of(project, index),
            project.zoom,
        );
        let thumb =
            image::imageops::resize(&frame, width, height, image::imageops::FilterType::Triangle);
        let mut rgba = thumb.into_raw();
        let mut gif_frame = gif::Frame::from_rgba_speed(width as u16, height as u16, &mut rgba, 10);
        gif_frame.delay = (100.0 / project.fps).round().max(2.0) as u16;
        encoder
            .write_frame(&gif_frame)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn export_avi(project: &Project, path: &Path) -> Result<(), String> {
    let (start, end) = project.range();
    let mut jpegs = Vec::new();
    let mut width = 0u32;
    let mut height = 0u32;
    for index in start..=end {
        let frame = present(
            &load_frame(project, index)?,
            cursor_of(project, index),
            project.zoom,
        );
        if width == 0 {
            width = frame.width();
            height = frame.height();
        }
        jpegs.push(jpeg_bytes(&frame)?);
    }
    write_mjpeg_avi(
        path,
        width,
        height,
        project.fps.round().max(1.0) as u32,
        &jpegs,
    )
    .map_err(|error| error.to_string())
}

fn load_frame(project: &Project, index: u32) -> Result<RgbaImage, String> {
    image::open(project.frame_path(index))
        .map(|image| image.to_rgba8())
        .map_err(|error| format!("Missing frame {index}. {error}"))
}

pub fn present(image: &RgbaImage, cursor: [f32; 2], zoom: f64) -> RgbaImage {
    stamp_cursor(&zoomed(image, zoom), cursor, zoom)
}

pub(crate) fn cursor_of(project: &Project, index: u32) -> [f32; 2] {
    project
        .cursor
        .get(index.saturating_sub(1) as usize)
        .copied()
        .unwrap_or([0.5, 0.5])
}

fn stamp_cursor(image: &RgbaImage, cursor: [f32; 2], zoom: f64) -> RgbaImage {
    let zoom = zoom.clamp(1.0, 2.5);
    let (nx, ny) = if zoom <= 1.01 {
        (f64::from(cursor[0]), f64::from(cursor[1]))
    } else {
        let span = 1.0 / zoom;
        let margin = (1.0 - span) / 2.0;
        (
            (f64::from(cursor[0]) - margin) / span,
            (f64::from(cursor[1]) - margin) / span,
        )
    };
    if !(0.0..=1.0).contains(&nx) || !(0.0..=1.0).contains(&ny) {
        return image.clone();
    }
    let mut out = image.clone();
    let cx = (nx * f64::from(out.width().saturating_sub(1))).round() as i32;
    let cy = (ny * f64::from(out.height().saturating_sub(1))).round() as i32;
    let radius = 7i32;
    for y in (cy - radius)..=(cy + radius) {
        for x in (cx - radius)..=(cx + radius) {
            let dx = x - cx;
            let dy = y - cy;
            if dx * dx + dy * dy > radius * radius {
                continue;
            }
            if x < 0 || y < 0 || x >= out.width() as i32 || y >= out.height() as i32 {
                continue;
            }
            out.put_pixel(x as u32, y as u32, image::Rgba([232, 84, 48, 230]));
        }
    }
    out
}

fn zoomed(image: &RgbaImage, zoom: f64) -> RgbaImage {
    let zoom = zoom.clamp(1.0, 2.5);
    if zoom <= 1.01 {
        return image.clone();
    }
    let width = ((image.width() as f64) / zoom).round().max(2.0) as u32;
    let height = ((image.height() as f64) / zoom).round().max(2.0) as u32;
    let x = image.width().saturating_sub(width) / 2;
    let y = image.height().saturating_sub(height) / 2;
    image::imageops::crop_imm(image, x, y, width, height).to_image()
}

fn jpeg_bytes(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let rgb = image::DynamicImage::ImageRgba8(image.clone()).into_rgb8();
    let mut bytes = Vec::new();
    let mut encoder =
        image::codecs::jpeg::JpegEncoder::new_with_quality(std::io::Cursor::new(&mut bytes), 80);
    encoder
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

pub fn write_mjpeg_avi(
    path: &Path,
    width: u32,
    height: u32,
    fps: u32,
    frames: &[Vec<u8>],
) -> io::Result<()> {
    let fps = fps.max(1);
    let mut out = BufWriter::new(File::create(path)?);
    let hdrl = header_list(width, height, fps, frames);
    let mut movi = Vec::new();
    movi.extend(b"movi");
    let mut index = Vec::new();
    for frame in frames {
        let offset = movi.len() as u32;
        movi.extend(b"00dc");
        movi.extend((frame.len() as u32).to_le_bytes());
        movi.extend(frame);
        if frame.len() % 2 == 1 {
            movi.push(0);
        }
        index.extend(b"00dc");
        index.extend(0x10u32.to_le_bytes());
        index.extend(offset.to_le_bytes());
        index.extend((frame.len() as u32).to_le_bytes());
    }
    let movi_list = list(b"movi", &movi[4..]);
    let idx1 = chunk(b"idx1", &index);
    let body_len = 4 + hdrl.len() + movi_list.len() + idx1.len();
    out.write_all(b"RIFF")?;
    out.write_all(&(body_len as u32).to_le_bytes())?;
    out.write_all(b"AVI ")?;
    out.write_all(&hdrl)?;
    out.write_all(&movi_list)?;
    out.write_all(&idx1)?;
    Ok(())
}

fn header_list(width: u32, height: u32, fps: u32, frames: &[Vec<u8>]) -> Vec<u8> {
    let max_frame = frames.iter().map(Vec::len).max().unwrap_or(0) as u32;
    let mut avih = Vec::new();
    avih.extend((1_000_000u32 / fps).to_le_bytes());
    avih.extend((max_frame.saturating_mul(fps)).to_le_bytes());
    avih.extend(0u32.to_le_bytes());
    avih.extend(0x10u32.to_le_bytes());
    avih.extend((frames.len() as u32).to_le_bytes());
    avih.extend(0u32.to_le_bytes());
    avih.extend(1u32.to_le_bytes());
    avih.extend(max_frame.to_le_bytes());
    avih.extend(width.to_le_bytes());
    avih.extend(height.to_le_bytes());
    avih.extend([0u8; 16]);
    let mut strh = Vec::new();
    strh.extend(b"vids");
    strh.extend(b"MJPG");
    strh.extend(0u32.to_le_bytes());
    strh.extend(0u16.to_le_bytes());
    strh.extend(0u16.to_le_bytes());
    strh.extend(0u32.to_le_bytes());
    strh.extend(1u32.to_le_bytes());
    strh.extend(fps.to_le_bytes());
    strh.extend(0u32.to_le_bytes());
    strh.extend((frames.len() as u32).to_le_bytes());
    strh.extend(max_frame.to_le_bytes());
    strh.extend(0u32.to_le_bytes());
    strh.extend(0u32.to_le_bytes());
    strh.extend([0u8; 8]);
    let mut strf = Vec::new();
    strf.extend(40u32.to_le_bytes());
    strf.extend(width.to_le_bytes());
    strf.extend(height.to_le_bytes());
    strf.extend(1u16.to_le_bytes());
    strf.extend(24u16.to_le_bytes());
    strf.extend(b"MJPG");
    strf.extend(max_frame.to_le_bytes());
    strf.extend([0u8; 16]);
    let stream = list(
        b"strl",
        &[chunk(b"strh", &strh), chunk(b"strf", &strf)].concat(),
    );
    list(b"hdrl", &[chunk(b"avih", &avih), stream].concat())
}

fn chunk(id: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + data.len() + 1);
    out.extend(id);
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(data);
    if data.len() % 2 == 1 {
        out.push(0);
    }
    out
}

fn list(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend(b"LIST");
    out.extend(((4 + data.len()) as u32).to_le_bytes());
    out.extend(kind);
    out.extend(data);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn avi_contains_the_jpeg_frames() {
        let path = std::env::temp_dir().join(format!("screentrics-{}.avi", std::process::id()));
        let frames = [
            vec![0xFF, 0xD8, 0xFF, 0xD9],
            vec![0xFF, 0xD8, 0x00, 0xFF, 0xD9],
        ];
        write_mjpeg_avi(&path, 2, 2, 10, &frames).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"AVI ");
        assert!(
            bytes
                .windows(4)
                .any(|window| window == [0xFF, 0xD8, 0xFF, 0xD9])
        );
        assert!(bytes.windows(4).any(|window| window == *b"MJPG"));
        let _ = std::fs::remove_file(path);
    }
}
