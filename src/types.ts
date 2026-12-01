export type Tool = "pointer" | "rect" | "ellipse" | "line" | "arrow" | "text" | "pen";

export type Annotation = {
  id: string;
  kind: "rect" | "ellipse" | "line" | "arrow" | "pen" | "text";
  color: string;
  stroke: number;
  x: number;
  y: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  points?: { x: number; y: number }[];
  text?: string;
  size?: number;
};

export type AspectRatio = "auto" | "16:9" | "4:3" | "1:1" | "9:16";

export type CaptureStyle = {
  padding: number;
  backgroundMode: "wallpaper" | "color" | "gradient" | "image";
  wallpaper: number;
  backgroundColor: string;
  backgroundImage: string | null;
  blur: number;
  noise: number;
  borderStyle: number;
  radius: number;
  borderColor: string;
  thickness: number;
  shadowBlur: number;
  shadowY: number;
  shadowOpacity: number;
  scale: number;
  focusX: number;
  focusY: number;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  aspectRatio?: AspectRatio;
  showCursor?: boolean;
  cursorSize?: number;
};

export type ZoomClip = {
  id: string;
  start: number;
  end: number;
  scale: number;
  focusX?: number;
  focusY?: number;
};
export type TextClip = { id: string; start: number; end: number; text: string };
export type ImageClip = { id: string; start: number; end: number; src: string };

export type Motion = {
  duration: number;
  zooms: ZoomClip[];
  texts: TextClip[];
  images: ImageClip[];
};

export type Crop = { x: number; y: number; w: number; h: number };

export type CaptureDoc = {
  id: string;
  title: string;
  createdAt: number;
  width: number;
  height: number;
  style: CaptureStyle;
  annotations: Annotation[];
  crop: Crop;
  motion: Motion;
};

export type Captured = { id: string; width: number; height: number; thumb: string };

export type MonitorInfo = {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  primary: boolean;
};

export type WindowInfo = { id: string; title: string; app: string; width: number; height: number };

export type SourcePreview = {
  kind: "monitor" | "window";
  id: string;
  label: string;
  detail: string;
  width: number;
  height: number;
  thumb: string;
};

export type RecordingStatus = {
  running: boolean;
  paused: boolean;
  frames: number;
  fps: number;
  elapsedSecs: number;
  error: string;
  projectId: string | null;
};

export type RecordingProject = {
  version: number;
  id: string;
  name: string;
  created_at: number;
  fps: number;
  width: number;
  height: number;
  frame_count: number;
  trim_start: number;
  trim_end: number;
  zoom: number;
  source: string;
  cursor: [number, number][];
};

export type ProjectSummary = {
  project: RecordingProject;
  thumb: string | null;
};

export type ProjectStudioData = {
  style: CaptureStyle;
  motion: Motion;
  crop: Crop;
  annotations: Annotation[];
};

export type AppSettings = {
  countdown: 0 | 3 | 5;
  autoCopyStill: boolean;
  hideOnRecord: boolean;
  showCursorDefault: boolean;
};

const SETTINGS_KEY = "screentrics-settings-v1";

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        countdown: parsed.countdown === 0 || parsed.countdown === 5 ? parsed.countdown : 3,
        autoCopyStill: parsed.autoCopyStill ?? false,
        hideOnRecord: parsed.hideOnRecord ?? true,
        showCursorDefault: parsed.showCursorDefault ?? true,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    countdown: 3,
    autoCopyStill: false,
    hideOnRecord: true,
    showCursorDefault: true,
  };
}

export function saveSettings(settings: AppSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export type StylePreset = {
  id: string;
  name: string;
  swatch: string;
  style: Partial<CaptureStyle>;
};

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: "studio",
    name: "Studio",
    swatch: "linear-gradient(135deg, #0f6e56 0%, #1a3a4a 100%)",
    style: {
      padding: 64,
      backgroundMode: "wallpaper",
      wallpaper: 3,
      radius: 14,
      thickness: 0,
      shadowBlur: 36,
      shadowY: 18,
      shadowOpacity: 24,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    },
  },
  {
    id: "dawn",
    name: "Dawn",
    swatch: "linear-gradient(135deg, #ffb03a 0%, #2d62ff 100%)",
    style: {
      padding: 72,
      backgroundMode: "wallpaper",
      wallpaper: 0,
      radius: 16,
      thickness: 0,
      shadowBlur: 42,
      shadowY: 22,
      shadowOpacity: 28,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    },
  },
  {
    id: "midnight",
    name: "Midnight",
    swatch: "linear-gradient(135deg, #0f1419 0%, #1e293b 100%)",
    style: {
      padding: 56,
      backgroundMode: "wallpaper",
      wallpaper: 4,
      radius: 12,
      thickness: 1,
      borderColor: "#334155",
      shadowBlur: 44,
      shadowY: 20,
      shadowOpacity: 40,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    },
  },
  {
    id: "glass",
    name: "Glass",
    swatch: "linear-gradient(135deg, #6d5cff 0%, #c7b6ff 100%)",
    style: {
      padding: 68,
      backgroundMode: "wallpaper",
      wallpaper: 1,
      radius: 18,
      thickness: 4,
      borderColor: "#ffffff",
      shadowBlur: 32,
      shadowY: 16,
      shadowOpacity: 22,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    },
  },
  {
    id: "minimal",
    name: "Minimal",
    swatch: "linear-gradient(135deg, #f2f4f7 0%, #e3e6ec 100%)",
    style: {
      padding: 36,
      backgroundMode: "color",
      backgroundColor: "#f2f4f7",
      radius: 10,
      thickness: 1,
      borderColor: "#d4d8e0",
      shadowBlur: 18,
      shadowY: 8,
      shadowOpacity: 12,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    },
  },
  {
    id: "raw",
    name: "Clean",
    swatch: "linear-gradient(135deg, #1a1e27 0%, #1a1e27 100%)",
    style: {
      padding: 0,
      radius: 0,
      thickness: 0,
      shadowBlur: 0,
      shadowY: 0,
      shadowOpacity: 0,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    },
  },
];

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export function defaultStyle(): CaptureStyle {
  return {
    padding: 64,
    backgroundMode: "wallpaper",
    wallpaper: 0,
    backgroundColor: "#ffffff",
    backgroundImage: null,
    blur: 0,
    noise: 0,
    borderStyle: 0,
    radius: 14,
    borderColor: "#ffffff",
    thickness: 0,
    shadowBlur: 36,
    shadowY: 18,
    shadowOpacity: 22,
    scale: 1,
    focusX: 0,
    focusY: 0,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    aspectRatio: "auto",
    showCursor: true,
    cursorSize: 1,
  };
}

export function frameOf(style: Partial<CaptureStyle>) {
  const base = defaultStyle();
  const clamp = (value: number | undefined, fallback: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value ?? fallback));
  return {
    scale: clamp(style.scale, base.scale, 1, 3),
    focusX: clamp(style.focusX, 0, -100, 100),
    focusY: clamp(style.focusY, 0, -100, 100),
    rotateX: clamp(style.rotateX, 0, -60, 60),
    rotateY: clamp(style.rotateY, 0, -60, 60),
    rotateZ: clamp(style.rotateZ, 0, -60, 60),
  };
}

export function createDoc(captured: Captured, title: string): CaptureDoc {
  return {
    id: captured.id,
    title,
    createdAt: Date.now(),
    width: captured.width,
    height: captured.height,
    style: defaultStyle(),
    annotations: [],
    crop: { x: 0, y: 0, w: 1, h: 1 },
    motion: { duration: 5, zooms: [], texts: [], images: [] },
  };
}

export function isDoc(value: unknown): value is CaptureDoc {
  if (!value || typeof value !== "object") return false;
  const doc = value as CaptureDoc;
  return (
    typeof doc.id === "string" &&
    typeof doc.title === "string" &&
    typeof doc.width === "number" &&
    !!doc.style &&
    !!doc.crop &&
    !!doc.motion
  );
}

export function motionOf(motion: Partial<Motion> | undefined): Motion {
  return {
    duration: motion?.duration ?? 5,
    zooms: motion?.zooms ?? [],
    texts: motion?.texts ?? [],
    images: motion?.images ?? [],
  };
}

export function formatTime(seconds: number) {
  const clamped = Math.max(0, seconds);
  const minutes = Math.floor(clamped / 60);
  const whole = Math.floor(clamped % 60);
  const tenth = Math.floor((clamped % 1) * 10);
  return `${minutes}:${whole.toString().padStart(2, "0")}.${tenth}`;
}

export function messageOf(error: unknown) {
  const message = typeof error === "string" ? error : error instanceof Error ? error.message : "Something went wrong.";
  if (message.includes("invoke") || message.includes("transformCallback")) {
    return "Capture runs in the Screentrics desktop window. Use the app that opens with npm run tauri dev.";
  }
  return message;
}
