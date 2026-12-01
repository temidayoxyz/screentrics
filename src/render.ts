import { frameOf, uid, type Annotation, type AspectRatio, type CaptureDoc, type Crop, type ZoomClip } from "./types";

export type Layout = {
  width: number;
  height: number;
  room: number;
  card: { x: number; y: number; w: number; h: number };
  image: { x: number; y: number; w: number; h: number };
  radii: [number, number, number, number];
  outerRadius: number;
};

export const WALLPAPER_COUNT = 8;

function clampRadius(value: number, width: number, height: number) {
  return Math.max(0, Math.min(value, Math.min(width, height) / 2));
}

function cornerRadii(style: number, radius: number, width: number, height: number): [number, number, number, number] {
  const round = clampRadius(radius, width, height);
  const sharp = Math.min(2, round);
  if (style === 1) return [round, round, sharp, sharp];
  if (style === 2) return [sharp, sharp, sharp, sharp];
  if (style === 3) return Array(4).fill(clampRadius(radius * 1.8, width, height)) as [number, number, number, number];
  return [round, round, round, round];
}

function targetAspect(ratio?: AspectRatio): number | null {
  if (ratio === "16:9") return 16 / 9;
  if (ratio === "4:3") return 4 / 3;
  if (ratio === "1:1") return 1;
  if (ratio === "9:16") return 9 / 16;
  return null;
}

export function layoutOf(doc: CaptureDoc): Layout {
  const cropW = Math.max(2, doc.width * doc.crop.w);
  const cropH = Math.max(2, doc.height * doc.crop.h);
  const pad = doc.style.padding;
  const room = Math.ceil(doc.style.shadowBlur + Math.abs(doc.style.shadowY) + 28);
  let cardW = cropW + pad * 2;
  let cardH = cropH + pad * 2;
  const desired = targetAspect(doc.style.aspectRatio);
  if (desired) {
    const current = cardW / cardH;
    if (current < desired) {
      cardW = cardH * desired;
    } else if (current > desired) {
      cardH = cardW / desired;
    }
  }
  const card = { x: room, y: room, w: cardW, h: cardH };
  const radii = cornerRadii(doc.style.borderStyle, doc.style.radius, cropW, cropH);
  return {
    width: Math.round(card.w + room * 2),
    height: Math.round(card.h + room * 2),
    room,
    card,
    image: {
      x: room + (cardW - cropW) / 2,
      y: room + (cardH - cropH) / 2,
      w: cropW,
      h: cropH,
    },
    radii,
    outerRadius: pad > 8 || desired ? Math.max(22, radii[0]) : radii[0],
  };
}

export function zoomStateAt(doc: CaptureDoc, time: number): { zoom: number; focusX: number; focusY: number } {
  const clip = doc.motion.zooms.find((item) => time >= item.start && time <= item.end);
  if (!clip) return { zoom: 1, focusX: 0, focusY: 0 };
  const span = Math.max(0.05, clip.end - clip.start);
  const t = Math.min(1, Math.max(0, (time - clip.start) / span));
  const edge = 0.22;
  let amount = 1;
  if (t < edge) amount = t / edge;
  else if (t > 1 - edge) amount = (1 - t) / edge;
  const eased = amount * amount * (3 - 2 * amount);
  return {
    zoom: 1 + (clip.scale - 1) * eased,
    focusX: (clip.focusX ?? 0) * eased,
    focusY: (clip.focusY ?? 0) * eased,
  };
}

export function zoomAt(doc: CaptureDoc, time: number) {
  return zoomStateAt(doc, time).zoom;
}

export function generateAutoZooms(cursor: [number, number][], fps: number, duration: number): ZoomClip[] {
  if (!cursor.length || duration < 1.2) return [];
  const step = Math.max(1, Math.round(fps * 0.4));
  const clips: ZoomClip[] = [];
  let i = 0;
  while (i < cursor.length) {
    const [cx, cy] = cursor[i];
    let j = i + 1;
    while (j < cursor.length) {
      const [nx, ny] = cursor[j];
      if (Math.hypot(nx - cx, ny - cy) > 0.08) break;
      j += 1;
    }
    const dwellSecs = (j - i) / fps;
    if (dwellSecs >= 0.8 && dwellSecs <= 4.5) {
      const start = Math.max(0, i / fps - 0.2);
      const end = Math.min(duration, j / fps + 0.2);
      if (end - start >= 0.9 && !clips.some((c) => start < c.end + 0.4 && end > c.start - 0.4)) {
        clips.push({
          id: uid(),
          start: Number(start.toFixed(2)),
          end: Number(end.toFixed(2)),
          scale: 1.65,
          focusX: Math.round((0.5 - cx) * 140),
          focusY: Math.round((0.5 - cy) * 140),
        });
      }
      i = j + step;
    } else {
      i += step;
    }
  }
  return clips.slice(0, 8);
}

export function captionAt(doc: CaptureDoc, time: number) {
  return doc.motion.texts.find((item) => time >= item.start && time <= item.end)?.text ?? null;
}

export function overlayAt(doc: CaptureDoc, time: number) {
  return doc.motion.images?.find((item) => time >= item.start && time <= item.end)?.src ?? null;
}

function traceRound(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number],
) {
  const [tl, tr, br, bl] = (typeof radii === "number" ? [radii, radii, radii, radii] : radii).map((radius) =>
    clampRadius(radius, w, h),
  );
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.arcTo(x + w, y, x + w, y + h, tr);
  ctx.arcTo(x + w, y + h, x, y + h, br);
  ctx.arcTo(x, y + h, x, y, bl);
  ctx.arcTo(x, y, x + w, y, tl);
  ctx.closePath();
}

function paintWallpaper(ctx: CanvasRenderingContext2D, index: number, w: number, h: number) {
  const choice = ((index % WALLPAPER_COUNT) + WALLPAPER_COUNT) % WALLPAPER_COUNT;
  if (choice === 0) {
    const wash = ctx.createLinearGradient(0, 0, w, h);
    wash.addColorStop(0, "#ffb03a");
    wash.addColorStop(0.34, "#ff7a3c");
    wash.addColorStop(0.58, "#49c8ff");
    wash.addColorStop(1, "#2d62ff");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  } else if (choice === 1) {
    const wash = ctx.createLinearGradient(0, h, w, 0);
    wash.addColorStop(0, "#24124a");
    wash.addColorStop(0.45, "#6d5cff");
    wash.addColorStop(1, "#c7b6ff");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  } else if (choice === 2) {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#ffb15a");
    sky.addColorStop(0.42, "#ff8d6a");
    sky.addColorStop(0.43, "#243246");
    sky.addColorStop(1, "#101820");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
  } else if (choice === 3) {
    const wash = ctx.createLinearGradient(0, h, w, 0);
    wash.addColorStop(0, "#08384a");
    wash.addColorStop(0.5, "#1aa58d");
    wash.addColorStop(1, "#b7fff2");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  } else if (choice === 4) {
    const wash = ctx.createLinearGradient(0, 0, w, h);
    wash.addColorStop(0, "#0b1016");
    wash.addColorStop(0.55, "#182232");
    wash.addColorStop(1, "#0f172a");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  } else if (choice === 5) {
    const wash = ctx.createLinearGradient(0, 0, w, h);
    wash.addColorStop(0, "#4c1d95");
    wash.addColorStop(0.5, "#db2777");
    wash.addColorStop(1, "#f97316");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  } else if (choice === 6) {
    const wash = ctx.createLinearGradient(0, h, w, 0);
    wash.addColorStop(0, "#064e3b");
    wash.addColorStop(0.55, "#059669");
    wash.addColorStop(1, "#6ee7b7");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  } else {
    const wash = ctx.createLinearGradient(0, 0, w, h);
    wash.addColorStop(0, "#1e1b4b");
    wash.addColorStop(0.45, "#0284c7");
    wash.addColorStop(1, "#5eead4");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
  }
  const glow = ctx.createRadialGradient(w * 0.18, h * 0.22, 8, w * 0.2, h * 0.25, w * 0.55);
  glow.addColorStop(0, "rgba(255,255,255,0.28)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
}

let noiseTile: HTMLCanvasElement | null = null;
function noiseSource() {
  if (noiseTile) return noiseTile;
  noiseTile = document.createElement("canvas");
  noiseTile.width = 140;
  noiseTile.height = 140;
  const context = noiseTile.getContext("2d");
  if (!context) return noiseTile;
  const pixels = context.createImageData(140, 140);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const value = Math.random() * 255;
    pixels.data[index] = value;
    pixels.data[index + 1] = value;
    pixels.data[index + 2] = value;
    pixels.data[index + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return noiseTile;
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  doc: CaptureDoc,
  area: { x: number; y: number; w: number; h: number },
  background: CanvasImageSource | null | undefined,
  clip: boolean,
) {
  const { style } = doc;
  ctx.save();
  if (clip) {
    traceRound(ctx, area.x, area.y, area.w, area.h, style.padding > 8 ? Math.max(22, style.radius) : style.radius);
    ctx.clip();
  }
  if (style.blur > 0) ctx.filter = `blur(${style.blur}px)`;
  if (style.backgroundMode === "image" && background) {
    ctx.drawImage(background, area.x, area.y, area.w, area.h);
  } else if (style.backgroundMode === "color") {
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(area.x, area.y, area.w, area.h);
  } else if (style.backgroundMode === "gradient") {
    const gradient = ctx.createLinearGradient(area.x, area.y, area.x + area.w, area.y + area.h);
    gradient.addColorStop(0, style.backgroundColor);
    gradient.addColorStop(1, "#1c1c1e");
    ctx.fillStyle = gradient;
    ctx.fillRect(area.x, area.y, area.w, area.h);
  } else {
    ctx.save();
    ctx.translate(area.x, area.y);
    paintWallpaper(ctx, style.wallpaper, area.w, area.h);
    ctx.restore();
  }
  ctx.filter = "none";
  if (style.noise > 0) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.45, style.noise / 180);
    const tile = noiseSource();
    const pattern = ctx.createPattern(tile, "repeat");
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(area.x, area.y, area.w, area.h);
    }
    ctx.restore();
  }
  ctx.restore();
}

function placedImage(lay: Layout, frame: ReturnType<typeof frameOf>, zoom: number) {
  const scale = frame.scale * zoom;
  const w = lay.image.w * scale;
  const h = lay.image.h * scale;
  const dx = (frame.focusX / 100) * lay.image.w * 0.75;
  const dy = (frame.focusY / 100) * lay.image.h * 0.75;
  return {
    x: lay.image.x + lay.image.w / 2 - w / 2 + dx,
    y: lay.image.y + lay.image.h / 2 - h / 2 + dy,
    w,
    h,
  };
}

function drawArrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, stroke: number) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(10, stroke * 3.2);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(angle) * head * 0.6, y2 - Math.sin(angle) * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - 0.4), y2 - head * Math.sin(angle - 0.4));
  ctx.lineTo(x2 - head * Math.cos(angle + 0.4), y2 - head * Math.sin(angle + 0.4));
  ctx.closePath();
  ctx.fill();
}

function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  doc: CaptureDoc,
  image: Layout["image"],
  selectedId: string | null,
) {
    const mapX = (value: number) => image.x + ((value - doc.crop.x) / doc.crop.w) * image.w;
    const mapY = (value: number) => image.y + ((value - doc.crop.y) / doc.crop.h) * image.h;
    for (const mark of doc.annotations) {
    ctx.save();
    ctx.lineWidth = mark.stroke;
    ctx.strokeStyle = mark.color;
    ctx.fillStyle = mark.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if ((mark.kind === "rect" || mark.kind === "ellipse") && mark.w != null && mark.h != null) {
      const x = mapX(mark.x);
      const y = mapY(mark.y);
      const w = (mark.w / doc.crop.w) * image.w;
      const h = (mark.h / doc.crop.h) * image.h;
      if (mark.kind === "rect") {
        ctx.strokeRect(x, y, w, h);
      } else {
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if ((mark.kind === "line" || mark.kind === "arrow") && mark.x2 != null && mark.y2 != null) {
      const x1 = mapX(mark.x);
      const y1 = mapY(mark.y);
      const x2 = mapX(mark.x2);
      const y2 = mapY(mark.y2);
      if (mark.kind === "line") {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else {
        drawArrow(ctx, x1, y1, x2, y2, mark.stroke);
      }
    } else if (mark.kind === "pen" && mark.points && mark.points.length > 1) {
      ctx.beginPath();
      mark.points.forEach((point, index) => {
        const x = mapX(point.x);
        const y = mapY(point.y);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    } else if (mark.kind === "text") {
      const size = mark.size ?? 32;
      ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillText(mark.text || "Text", mapX(mark.x), mapY(mark.y));
    }
    if (mark.id === selectedId) {
      const bounds = markBounds(mark, image, doc.crop);
      if (bounds) {
        ctx.strokeStyle = "#0a84ff";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bounds.x - 4, bounds.y - 4, bounds.w + 8, bounds.h + 8);
      }
    }
    ctx.restore();
  }
}

function markBounds(mark: Annotation, image: Layout["image"], crop: Crop) {
  const mapX = (value: number) => image.x + ((value - crop.x) / crop.w) * image.w;
  const mapY = (value: number) => image.y + ((value - crop.y) / crop.h) * image.h;
  if ((mark.kind === "rect" || mark.kind === "ellipse") && mark.w != null && mark.h != null) {
    const x = mapX(mark.x);
    const y = mapY(mark.y);
    const w = (mark.w / crop.w) * image.w;
    const h = (mark.h / crop.h) * image.h;
    return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) };
  }
  if ((mark.kind === "line" || mark.kind === "arrow") && mark.x2 != null && mark.y2 != null) {
    const x1 = mapX(mark.x);
    const y1 = mapY(mark.y);
    const x2 = mapX(mark.x2);
    const y2 = mapY(mark.y2);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }
  if (mark.kind === "pen" && mark.points?.length) {
    const xs = mark.points.map((point) => mapX(point.x));
    const ys = mark.points.map((point) => mapY(point.y));
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  if (mark.kind === "text") {
    const size = mark.size ?? 32;
    const width = Math.max(24, (mark.text || "Text").length * size * 0.56);
    return { x: mapX(mark.x), y: mapY(mark.y) - size, w: width, h: size * 1.2 };
  }
  return null;
}

export function renderComposition(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  doc: CaptureDoc,
  options: {
    zoom: number;
    focusX?: number;
    focusY?: number;
    cursor?: [number, number] | null;
    caption: string | null;
    overlay?: HTMLImageElement | null;
    selectedId: string | null;
    showCrop: boolean;
    background?: CanvasImageSource | null;
  },
) {
  const lay = layoutOf(doc);
  const frame = frameOf(doc.style);
  const effectiveFrame = {
    ...frame,
    focusX: Math.max(-100, Math.min(100, frame.focusX + (options.focusX ?? 0))),
    focusY: Math.max(-100, Math.min(100, frame.focusY + (options.focusY ?? 0))),
  };
  const placed = placedImage(lay, effectiveFrame, options.zoom);
  const perspective = Math.max(lay.card.w, lay.card.h) * 2.4;
  ctx.clearRect(0, 0, lay.width, lay.height);
  paintBackground(ctx, doc, lay.card, options.background, true);

  const buffer = cardBuffer(placed.w, placed.h);
  paintCard(buffer.ctx, source, sourceWidth, sourceHeight, doc, lay, placed, options);
  ctx.save();
  traceRound(ctx, lay.card.x, lay.card.y, lay.card.w, lay.card.h, lay.outerRadius);
  ctx.clip();
  drawCardShadow(ctx, placed, doc, perspective);
  drawQuad(
    ctx,
    buffer.canvas,
    projectCard(placed.x, placed.y, placed.w, placed.h, frame.rotateX, frame.rotateY, frame.rotateZ, perspective),
  );
  ctx.restore();
  return lay;
}

function paintCard(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  doc: CaptureDoc,
  lay: Layout,
  placed: { x: number; y: number; w: number; h: number },
  options: {
    zoom: number;
    focusX?: number;
    focusY?: number;
    cursor?: [number, number] | null;
    caption: string | null;
    overlay?: HTMLImageElement | null;
    selectedId: string | null;
    showCrop: boolean;
    background?: CanvasImageSource | null;
  },
) {
  const scale = placed.w / lay.image.w;
  const local = { x: 0, y: 0, w: placed.w, h: placed.h };
  const radii = lay.radii.map((radius) => radius * scale) as [number, number, number, number];
  ctx.save();
  traceRound(ctx, 0, 0, placed.w, placed.h, radii);
  ctx.clip();
  const sx = doc.crop.x * sourceWidth;
  const sy = doc.crop.y * sourceHeight;
  const sw = Math.max(1, doc.crop.w * sourceWidth);
  const sh = Math.max(1, doc.crop.h * sourceHeight);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, placed.w, placed.h);
  drawAnnotations(ctx, doc, local, options.selectedId);
  if (options.cursor && doc.style.showCursor !== false) {
    const cx = ((options.cursor[0] - doc.crop.x) / doc.crop.w) * placed.w;
    const cy = ((options.cursor[1] - doc.crop.y) / doc.crop.h) * placed.h;
    if (cx >= -20 && cy >= -20 && cx <= placed.w + 20 && cy <= placed.h + 20) {
      drawCursor(ctx, cx, cy, scale * (doc.style.cursorSize ?? 1));
    }
  }
  ctx.restore();

  if (doc.style.thickness > 0) {
    ctx.save();
    ctx.strokeStyle = doc.style.borderColor;
    ctx.lineWidth = doc.style.thickness * scale;
    traceRound(ctx, 0, 0, placed.w, placed.h, radii);
    ctx.stroke();
    ctx.restore();
  }

  if (options.overlay) drawOverlay(ctx, options.overlay, local);

  if (options.caption) {
    ctx.save();
    ctx.font = `600 ${Math.round(28 * scale)}px "Segoe UI", system-ui, sans-serif`;
    const text = options.caption;
    const width = ctx.measureText(text).width;
    const pillW = width + 28 * scale;
    const pillH = 40 * scale;
    const x = (placed.w - pillW) / 2;
    const y = placed.h - pillH - 22 * scale;
    traceRound(ctx, x, y, pillW, pillH, 20 * scale);
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    ctx.fill();
    ctx.fillStyle = "#1c1c1e";
    ctx.fillText(text, x + 14 * scale, y + 27 * scale);
    ctx.restore();
  }

  if (options.showCrop) {
    ctx.save();
    ctx.strokeStyle = "#0a84ff";
    ctx.lineWidth = 1.5 * scale;
    ctx.strokeRect(0, 0, placed.w, placed.h);
    ctx.fillStyle = "#fff";
    for (const point of cropHandles(local)) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 6 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawCursor(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = Math.max(0.5, size);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 22);
  ctx.lineTo(5.5, 17);
  ctx.lineTo(9.5, 25);
  ctx.lineTo(12.8, 23.4);
  ctx.lineTo(8.8, 15.4);
  ctx.lineTo(15.5, 15.4);
  ctx.closePath();
  ctx.fillStyle = "#111827";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.restore();
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement,
  image: { x: number; y: number; w: number; h: number },
) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  if (!width || !height) return;
  const maxW = image.w * 0.28;
  const maxH = image.h * 0.34;
  const fit = Math.min(maxW / width, maxH / height);
  const w = width * fit;
  const h = height * fit;
  const x = image.x + image.w - w - image.w * 0.04;
  const y = image.y + image.h - h - image.h * 0.06;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.28)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  traceRound(ctx, x, y, w, h, 12);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.clip();
  ctx.drawImage(source, x, y, w, h);
  ctx.restore();
}

type Point = { x: number; y: number };

let cardCanvas: HTMLCanvasElement | null = null;

function cardBuffer(width: number, height: number) {
  if (!cardCanvas) cardCanvas = document.createElement("canvas");
  return prepareBuffer(cardCanvas, width, height);
}

function prepareBuffer(canvas: HTMLCanvasElement, width: number, height: number) {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  if (canvas.width !== safeW || canvas.height !== safeH) {
    canvas.width = safeW;
    canvas.height = safeH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not draw the capture.");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, safeW, safeH);
  return { canvas, ctx };
}

function projectCard(
  x: number,
  y: number,
  w: number,
  h: number,
  rx: number,
  ry: number,
  rz: number,
  perspective: number,
): Point[] {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const ax = (rx * Math.PI) / 180;
  const ay = (ry * Math.PI) / 180;
  const az = (rz * Math.PI) / 180;
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([px, py]) => {
    const x1 = px * Math.cos(az) - py * Math.sin(az);
    const y1 = px * Math.sin(az) + py * Math.cos(az);
    const y2 = y1 * Math.cos(ax);
    const z2 = y1 * Math.sin(ax);
    const x3 = z2 * Math.sin(ay) + x1 * Math.cos(ay);
    const z3 = z2 * Math.cos(ay) - x1 * Math.sin(ay);
    const depth = perspective / Math.max(80, perspective + z3);
    return { x: cx + x3 * depth, y: cy + y2 * depth };
  });
}

function drawCardShadow(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; w: number; h: number },
  doc: CaptureDoc,
  perspective: number,
) {
  const frame = frameOf(doc.style);
  const [tl, tr, br, bl] = projectCard(
    rect.x,
    rect.y,
    rect.w,
    rect.h,
    frame.rotateX,
    frame.rotateY,
    frame.rotateZ,
    perspective,
  );
  ctx.save();
  ctx.filter = doc.style.shadowBlur > 0 ? `blur(${doc.style.shadowBlur}px)` : "none";
  ctx.fillStyle = `rgba(28, 32, 40, ${doc.style.shadowOpacity / 100})`;
  ctx.beginPath();
  ctx.moveTo(tl.x, tl.y + doc.style.shadowY);
  ctx.lineTo(tr.x, tr.y + doc.style.shadowY);
  ctx.lineTo(br.x, br.y + doc.style.shadowY);
  ctx.lineTo(bl.x, bl.y + doc.style.shadowY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawQuad(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, quad: Point[]) {
  const [tl, tr, br, bl] = quad;
  const flat =
    Math.abs(tl.x - bl.x) < 0.4 &&
    Math.abs(tr.x - br.x) < 0.4 &&
    Math.abs(tl.y - tr.y) < 0.4 &&
    Math.abs(bl.y - br.y) < 0.4;
  if (flat) {
    ctx.drawImage(source, tl.x, tl.y);
    return;
  }
  const strips = 56;
  for (let index = 0; index < strips; index += 1) {
    const start = index / strips;
    const end = (index + 1) / strips;
    const topLeft = mix(tl, bl, start);
    const topRight = mix(tr, br, start);
    const bottomLeft = mix(tl, bl, end);
    const sy = start * source.height;
    const sh = Math.max(1, (end - start) * source.height);
    ctx.save();
    ctx.transform(
      (topRight.x - topLeft.x) / source.width,
      (topRight.y - topLeft.y) / source.width,
      (bottomLeft.x - topLeft.x) / sh,
      (bottomLeft.y - topLeft.y) / sh,
      topLeft.x,
      topLeft.y,
    );
    ctx.drawImage(source, 0, sy, source.width, Math.ceil(sh) + 1, 0, 0, source.width, sh);
    ctx.restore();
  }
}

function mix(from: Point, to: Point, t: number): Point {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

export function flattenPoint(doc: CaptureDoc, x: number, y: number) {
  const frame = frameOf(doc.style);
  const lay = layoutOf(doc);
  if (x < lay.card.x || y < lay.card.y || x > lay.card.x + lay.card.w || y > lay.card.y + lay.card.h) {
    return { x: -1, y: -1 };
  }
  const placed = placedImage(lay, frame, 1);
  if (Math.abs(frame.rotateX) + Math.abs(frame.rotateY) + Math.abs(frame.rotateZ) < 0.4) {
    return mapPlacedToImage(lay, placed, x, y);
  }
  const perspective = Math.max(lay.card.w, lay.card.h) * 2.4;
  const [tl, tr, br, bl] = projectCard(
    placed.x,
    placed.y,
    placed.w,
    placed.h,
    frame.rotateX,
    frame.rotateY,
    frame.rotateZ,
    perspective,
  );
  let u = 0.5;
  let v = 0.5;
  for (let step = 0; step < 10; step += 1) {
    const top = mix(tl, tr, u);
    const bottom = mix(bl, br, u);
    const point = mix(top, bottom, v);
    const du = mix({ x: tr.x - tl.x, y: tr.y - tl.y }, { x: br.x - bl.x, y: br.y - bl.y }, v);
    const dv = { x: bottom.x - top.x, y: bottom.y - top.y };
    const det = du.x * dv.y - du.y * dv.x;
    if (Math.abs(det) < 0.0001) break;
    const dx = x - point.x;
    const dy = y - point.y;
    u = Math.min(1, Math.max(0, u + (dx * dv.y - dy * dv.x) / det));
    v = Math.min(1, Math.max(0, v + (du.x * dy - du.y * dx) / det));
  }
  return mapPlacedToImage(lay, placed, placed.x + u * placed.w, placed.y + v * placed.h);
}

function mapPlacedToImage(
  lay: Layout,
  placed: { x: number; y: number; w: number; h: number },
  x: number,
  y: number,
) {
  return {
    x: lay.image.x + ((x - placed.x) / placed.w) * lay.image.w,
    y: lay.image.y + ((y - placed.y) / placed.h) * lay.image.h,
  };
}

export type CropEdge = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se" | "move";

function cropHandles(image: Layout["image"]) {
  const { x, y, w, h } = image;
  return [
    { edge: "nw" as const, x, y },
    { edge: "n" as const, x: x + w / 2, y },
    { edge: "ne" as const, x: x + w, y },
    { edge: "e" as const, x: x + w, y: y + h / 2 },
    { edge: "se" as const, x: x + w, y: y + h },
    { edge: "s" as const, x: x + w / 2, y: y + h },
    { edge: "sw" as const, x, y: y + h },
    { edge: "w" as const, x, y: y + h / 2 },
  ];
}

export function hitCropHandle(doc: CaptureDoc, px: number, py: number): CropEdge | null {
  const image = layoutOf(doc).image;
  let closest: { edge: CropEdge; distance: number } | null = null;
  for (const handle of cropHandles(image)) {
    const distance = Math.hypot(px - handle.x, py - handle.y);
    if (distance < 18 && (!closest || distance < closest.distance)) closest = { edge: handle.edge, distance };
  }
  if (closest) return closest.edge;
  if (px >= image.x && px <= image.x + image.w && py >= image.y && py <= image.y + image.h) return "move";
  return null;
}

export function resizeCrop(origin: Crop, edge: CropEdge, dnx: number, dny: number): Crop {
  const min = 0.04;
  let { x, y, w, h } = origin;
  const applyX = edge.includes("w") || edge === "move";
  const applyY = edge.includes("n") || edge === "move";
  const applyR = edge.includes("e");
  const applyB = edge.includes("s");
  if (edge === "move") {
    x = Math.min(1 - w, Math.max(0, x + dnx));
    y = Math.min(1 - h, Math.max(0, y + dny));
    return { x, y, w, h };
  }
  if (applyX) {
    const next = x + dnx;
    const right = x + w;
    x = Math.max(0, Math.min(next, right - min));
    w = right - x;
  }
  if (applyR) w = Math.max(min, Math.min(1 - x, w + dnx));
  if (applyY) {
    const next = y + dny;
    const bottom = y + h;
    y = Math.max(0, Math.min(next, bottom - min));
    h = bottom - y;
  }
  if (applyB) h = Math.max(min, Math.min(1 - y, h + dny));
  return { x, y, w, h };
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function pointInImage(doc: CaptureDoc, px: number, py: number) {
  const image = layoutOf(doc).image;
  if (px < image.x || py < image.y || px > image.x + image.w || py > image.y + image.h) return null;
  return {
    x: doc.crop.x + ((px - image.x) / image.w) * doc.crop.w,
    y: doc.crop.y + ((py - image.y) / image.h) * doc.crop.h,
  };
}

export function hitTest(doc: CaptureDoc, px: number, py: number) {
  const image = layoutOf(doc).image;
  const local = pointInImage(doc, px, py);
  if (!local) return null;
  for (let index = doc.annotations.length - 1; index >= 0; index -= 1) {
    const mark = doc.annotations[index];
    if ((mark.kind === "rect" || mark.kind === "ellipse") && mark.w != null && mark.h != null) {
      const x = Math.min(mark.x, mark.x + mark.w);
      const y = Math.min(mark.y, mark.y + mark.h);
      const w = Math.abs(mark.w);
      const h = Math.abs(mark.h);
      if (local.x >= x && local.x <= x + w && local.y >= y && local.y <= y + h) return mark.id;
    } else if ((mark.kind === "line" || mark.kind === "arrow") && mark.x2 != null && mark.y2 != null) {
      if (distanceToSegment(local.x, local.y, mark.x, mark.y, mark.x2, mark.y2) < 0.02) return mark.id;
    } else if (mark.kind === "pen" && mark.points) {
      if (mark.points.some((point) => Math.hypot(point.x - local.x, point.y - local.y) < 0.02)) return mark.id;
    } else if (mark.kind === "text") {
      const bounds = markBounds(mark, image, doc.crop);
      if (bounds && px >= bounds.x && px <= bounds.x + bounds.w && py >= bounds.y && py <= bounds.y + bounds.h) {
        return mark.id;
      }
    }
  }
  return null;
}
