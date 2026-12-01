import { useRef, useState, type ReactNode } from "react";
import { WALLPAPER_COUNT } from "./render";
import {
  frameOf,
  STYLE_PRESETS,
  type AspectRatio,
  type CaptureDoc,
  type CaptureStyle,
} from "./types";
import { Icon } from "./theme";

const WALLPAPER_CLASS = [
  "wash-dawn",
  "wash-dusk",
  "wash-shore",
  "wash-tide",
  "wash-obsidian",
  "wash-roseate",
  "wash-emerald",
  "wash-aurora",
];

const ASPECT_RATIOS: { id: AspectRatio; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "16:9", label: "16:9" },
  { id: "4:3", label: "4:3" },
  { id: "1:1", label: "1:1" },
  { id: "9:16", label: "9:16" },
];

type TabId = "style" | "backdrop" | "camera" | "cursor";

type InspectorProps = {
  doc: CaptureDoc;
  image: HTMLImageElement | null;
  isRecording?: boolean;
  onStyle: (style: Partial<CaptureStyle>) => void;
  onImage: (file: File) => void;
  onAutoZoom?: () => void;
  onClearZooms?: () => void;
};

export default function Inspector({
  doc,
  image,
  isRecording,
  onStyle,
  onImage,
  onAutoZoom,
  onClearZooms,
}: InspectorProps) {
  const [tab, setTab] = useState<TabId>("style");
  const style = doc.style;
  const frame = frameOf(style);

  const tabs: { id: TabId; label: string; icon: string }[] = [
    { id: "style", label: "Style", icon: "sliders2" },
    { id: "backdrop", label: "Backdrop", icon: "palette" },
    { id: "camera", label: "Camera", icon: "aspect-ratio" },
    ...(isRecording ? [{ id: "cursor" as const, label: "Cursor", icon: "cursor" }] : []),
  ];

  return (
    <aside className="inspector">
      <div className="inspector-tabs" role="tablist" aria-label="Inspector sections">
        {tabs.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "inspector-tab on" : "inspector-tab"}
            onClick={() => setTab(item.id)}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="inspector-scroll">
        {tab === "style" && (
          <>
            <Section title="Presets">
              <div className="preset-grid">
                {STYLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    className="preset-card"
                    onClick={() => onStyle(preset.style)}
                    title={`Apply ${preset.name} preset`}
                  >
                    <span className="preset-swatch" style={{ background: preset.swatch }} />
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>
            </Section>

            <Section title="Canvas Ratio">
              <div className="pill-group" role="group" aria-label="Aspect ratio">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio.id}
                    className={(style.aspectRatio ?? "auto") === ratio.id ? "pill on" : "pill"}
                    onClick={() => onStyle({ aspectRatio: ratio.id })}
                  >
                    {ratio.label}
                  </button>
                ))}
              </div>
              <Slider label="Padding" value={style.padding} min={0} max={160} onChange={(padding) => onStyle({ padding })} />
            </Section>

            <Section title="Frame & Border">
              <div className="border-styles">
                {[0, 1, 2, 3].map((index) => (
                  <button
                    key={index}
                    className={style.borderStyle === index ? "border-style on" : "border-style"}
                    aria-label={`Border style ${index + 1}`}
                    onClick={() => onStyle({ borderStyle: index })}
                  >
                    <i className={`corner corner-${index}`} />
                  </button>
                ))}
              </div>
              <Slider label="Radius" value={style.radius} min={0} max={80} onChange={(radius) => onStyle({ radius })} />
              <label className="hex">
                <input
                  aria-label="Border color"
                  type="color"
                  value={toHex(style.borderColor)}
                  onChange={(event) => onStyle({ borderColor: event.target.value })}
                />
                <span>{toHex(style.borderColor).toUpperCase()}</span>
              </label>
              <Slider label="Thickness" value={style.thickness} min={0} max={24} onChange={(thickness) => onStyle({ thickness })} />
            </Section>

            <Section title="Shadow">
              <Slider label="Blur" value={style.shadowBlur} min={0} max={80} onChange={(shadowBlur) => onStyle({ shadowBlur })} />
              <Slider label="Distance" value={style.shadowY} min={0} max={60} onChange={(shadowY) => onStyle({ shadowY })} />
              <Slider label="Opacity" value={style.shadowOpacity} min={0} max={80} onChange={(shadowOpacity) => onStyle({ shadowOpacity })} />
            </Section>
          </>
        )}

        {tab === "backdrop" && (
          <>
            <Section title="Background Type">
              <div className="pill-group">
                {(["wallpaper", "color", "gradient", "image"] as const).map((mode) => (
                  <button
                    key={mode}
                    className={style.backgroundMode === mode ? "pill on" : "pill"}
                    onClick={() => onStyle({ backgroundMode: mode })}
                  >
                    {mode[0].toUpperCase() + mode.slice(1)}
                  </button>
                ))}
              </div>
            </Section>

            {style.backgroundMode === "wallpaper" && (
              <Section title="Wallpapers">
                <div className="wallpapers-grid">
                  {Array.from({ length: WALLPAPER_COUNT }, (_, index) => (
                    <button
                      key={index}
                      className={
                        style.wallpaper === index
                          ? `swatch ${WALLPAPER_CLASS[index]} on`
                          : `swatch ${WALLPAPER_CLASS[index]}`
                      }
                      aria-label={`Wallpaper ${index + 1}`}
                      onClick={() => onStyle({ backgroundMode: "wallpaper", wallpaper: index })}
                    />
                  ))}
                </div>
              </Section>
            )}

            {(style.backgroundMode === "color" || style.backgroundMode === "gradient") && (
              <Section title={style.backgroundMode === "color" ? "Solid Color" : "Gradient Base"}>
                <label className="hex">
                  <input
                    aria-label="Background color"
                    type="color"
                    value={toHex(style.backgroundColor)}
                    onChange={(event) => onStyle({ backgroundColor: event.target.value })}
                  />
                  <span>{toHex(style.backgroundColor).toUpperCase()}</span>
                </label>
              </Section>
            )}

            {style.backgroundMode === "image" && (
              <Section title="Custom Image">
                <label className="choice">
                  <span>{style.backgroundImage ? "Replace image…" : "Choose image…"}</span>
                  <Icon name="upload" />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) onImage(file);
                      event.target.value = "";
                    }}
                  />
                </label>
              </Section>
            )}

            <Section title="Atmosphere">
              <Slider label="Blur" value={style.blur} min={0} max={40} onChange={(blur) => onStyle({ blur })} />
              <Slider label="Grain" value={style.noise} min={0} max={100} onChange={(noise) => onStyle({ noise })} />
            </Section>
          </>
        )}

        {tab === "camera" && (
          <>
            <Section title="Zoom & Focus">
              <ZoomPreview
                image={image}
                scale={frame.scale}
                x={frame.focusX}
                y={frame.focusY}
                onFocus={(focusX, focusY) => onStyle({ focusX, focusY })}
              />
              <Axis
                label="Scale"
                value={frame.scale}
                min={1}
                max={3}
                step={0.01}
                reset={1}
                format={(value) => `${value.toFixed(2)}×`}
                onChange={(scale) => onStyle({ scale })}
              />
            </Section>
            <Section title="Position">
              <PositionPad x={frame.focusX} y={frame.focusY} onChange={(focusX, focusY) => onStyle({ focusX, focusY })} />
              <Axis label="X" value={frame.focusX} min={-100} max={100} step={1} reset={0} onChange={(focusX) => onStyle({ focusX })} />
              <Axis label="Y" value={frame.focusY} min={-100} max={100} step={1} reset={0} onChange={(focusY) => onStyle({ focusY })} />
            </Section>
            <Section title="3D Perspective">
              <Axis label="Tilt X" value={frame.rotateX} min={-60} max={60} step={1} reset={0} onChange={(rotateX) => onStyle({ rotateX })} />
              <Axis label="Tilt Y" value={frame.rotateY} min={-60} max={60} step={1} reset={0} onChange={(rotateY) => onStyle({ rotateY })} />
              <Axis label="Roll Z" value={frame.rotateZ} min={-60} max={60} step={1} reset={0} onChange={(rotateZ) => onStyle({ rotateZ })} />
              <button
                type="button"
                className="subtle-button"
                onClick={() => onStyle({ scale: 1, focusX: 0, focusY: 0, rotateX: 0, rotateY: 0, rotateZ: 0 })}
              >
                <Icon name="arrow-counterclockwise" />
                Reset camera
              </button>
            </Section>
          </>
        )}

        {tab === "cursor" && isRecording && (
          <>
            <Section title="Pointer Overlay">
              <label className="toggle-row">
                <span>Show recorded cursor</span>
                <input
                  type="checkbox"
                  checked={style.showCursor !== false}
                  onChange={(e) => onStyle({ showCursor: e.target.checked })}
                />
              </label>
              <Axis
                label="Size"
                value={style.cursorSize ?? 1}
                min={0.6}
                max={2}
                step={0.05}
                reset={1}
                format={(v) => `${v.toFixed(2)}×`}
                onChange={(cursorSize) => onStyle({ cursorSize })}
              />
            </Section>
            <Section title="Smart Auto-Zoom">
              <p className="hint-text">
                Analyze recorded pointer activity to place smooth zoom segments where you paused or focused.
              </p>
              <button type="button" className="primary-wide" onClick={onAutoZoom}>
                <Icon name="magic" />
                Auto-generate zooms
              </button>
              <button type="button" className="subtle-button" onClick={onClearZooms}>
                <Icon name="trash" />
                Clear zoom clips ({doc.motion.zooms.length})
              </button>
            </Section>
          </>
        )}
      </div>
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className={open ? "section open" : "section"}>
      <button className="section-title" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {title}
        <Icon name={open ? "chevron-up" : "chevron-down"} />
      </button>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return <Axis label={label} value={value} min={min} max={max} step={1} onChange={onChange} />;
}

function Axis({
  label,
  value,
  min,
  max,
  step,
  reset,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  reset?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="slider">
      {reset !== undefined && (
        <button
          type="button"
          className="reset"
          aria-label={`Reset ${label}`}
          onClick={(event) => {
            event.preventDefault();
            onChange(reset);
          }}
        >
          <Icon name="x-lg" />
        </button>
      )}
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <em>{format ? format(value) : Math.round(value)}</em>
    </label>
  );
}

function ZoomPreview({
  image,
  scale,
  x,
  y,
  onFocus,
}: {
  image: HTMLImageElement | null;
  scale: number;
  x: number;
  y: number;
  onFocus: (x: number, y: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  function focusAt(event: React.PointerEvent<HTMLDivElement>) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const nextX = Math.round((((event.clientX - rect.left) / rect.width) * 2 - 1) * 100);
    const nextY = Math.round((((event.clientY - rect.top) / rect.height) * 2 - 1) * 100);
    onFocus(clamp(nextX), clamp(nextY));
  }
  return (
    <div
      className="zoom-preview"
      ref={ref}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        focusAt(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) focusAt(event);
      }}
    >
      {image && (
        <img
          src={image.src}
          alt=""
          style={{ transform: `scale(${scale})`, transformOrigin: `${50 + x / 2}% ${50 + y / 2}%` }}
        />
      )}
      <i className="zoom-target" style={{ left: `${50 + x / 2}%`, top: `${50 + y / 2}%` }} />
    </div>
  );
}

function PositionPad({ x, y, onChange }: { x: number; y: number; onChange: (x: number, y: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  function place(event: React.PointerEvent<HTMLDivElement>) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const nextX = Math.round((((event.clientX - rect.left) / rect.width) * 2 - 1) * 100);
    const nextY = Math.round((((event.clientY - rect.top) / rect.height) * 2 - 1) * 100);
    onChange(clamp(nextX), clamp(nextY));
  }
  return (
    <div
      className="pad"
      ref={ref}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        place(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) place(event);
      }}
    >
      <i style={{ left: `${50 + x / 2}%`, top: `${50 + y / 2}%` }} />
    </div>
  );
}

function clamp(value: number) {
  return Math.max(-100, Math.min(100, value));
}

function toHex(value: string) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
}
