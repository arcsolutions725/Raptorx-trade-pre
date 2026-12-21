"use client";

/**
 * Profile picture editor (Account › Edit profile): the chosen photo in the round avatar frame, dragged to place
 * it, with zoom, a quarter turn, and brightness / contrast / saturation. "Use picture" hands back a 256x256 image
 * (WebP, else JPEG) drawn exactly as the preview shows it.
 * Styles: styles/pages/account.css (.ac-ped).
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { RotateCw } from "lucide-react";
import { AVATAR_MAX_BYTES } from "@/lib/profile/username";

const OUT = 256;

type Look = { zoom: number; x: number; y: number; turn: number; brightness: number; contrast: number; saturation: number };
const START: Look = { zoom: 1, x: 0, y: 0, turn: 0, brightness: 100, contrast: 100, saturation: 100 };

/** How far the photo may move (a share of the frame) before an edge shows inside it. */
function panLimit(img: HTMLImageElement, look: Look) {
  const side = look.turn % 180 ? [img.naturalHeight, img.naturalWidth] : [img.naturalWidth, img.naturalHeight];
  const scale = (1 / Math.min(side[0], side[1])) * look.zoom;
  return { x: Math.max(0, (side[0] * scale - 1) / 2), y: Math.max(0, (side[1] * scale - 1) / 2) };
}

const clampLook = (img: HTMLImageElement, look: Look): Look => {
  const m = panLimit(img, look);
  return { ...look, x: Math.min(m.x, Math.max(-m.x, look.x)), y: Math.min(m.y, Math.max(-m.y, look.y)) };
};

/** The photo as the frame shows it: covering the square, moved, zoomed, turned, then its colours adjusted. */
function draw(canvas: HTMLCanvasElement, img: HTMLImageElement, look: Look) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const n = canvas.width;
  ctx.fillStyle = "#0a0908";
  ctx.fillRect(0, 0, n, n);
  const side = look.turn % 180 ? Math.min(img.naturalHeight, img.naturalWidth) : Math.min(img.naturalWidth, img.naturalHeight);
  const scale = (n / side) * look.zoom;
  ctx.save();
  ctx.translate(n / 2 + look.x * n, n / 2 + look.y * n);
  ctx.rotate((look.turn * Math.PI) / 180);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (-img.naturalWidth * scale) / 2, (-img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
  ctx.restore();
  if (look.brightness === 100 && look.contrast === 100 && look.saturation === 100) return;
  // by hand rather than ctx.filter, which not every browser draws with
  const data = ctx.getImageData(0, 0, n, n);
  const p = data.data;
  const b = look.brightness / 100;
  const c = look.contrast / 100;
  const s = look.saturation / 100;
  const fit = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let i = 0; i < p.length; i += 4) {
    let r = (p[i] * b - 128) * c + 128;
    let g = (p[i + 1] * b - 128) * c + 128;
    let bl = (p[i + 2] * b - 128) * c + 128;
    const grey = 0.299 * r + 0.587 * g + 0.114 * bl;
    r = grey + (r - grey) * s;
    g = grey + (g - grey) * s;
    bl = grey + (bl - grey) * s;
    p[i] = fit(r);
    p[i + 1] = fit(g);
    p[i + 2] = fit(bl);
  }
  ctx.putImageData(data, 0, 0);
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

async function exportPicture(img: HTMLImageElement, look: Look): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = OUT;
  canvas.height = OUT;
  draw(canvas, img, look);
  for (const [type, q] of [["image/webp", 0.88], ["image/jpeg", 0.88], ["image/jpeg", 0.7]] as const) {
    const blob = await toBlob(canvas, type, q);
    // a browser without WebP hands back a PNG instead: try JPEG next
    if (blob && blob.type === type && blob.size <= AVATAR_MAX_BYTES) return blob;
  }
  throw new Error("That picture couldn't be saved. Try another one.");
}

function Slider({ label, value, min, max, step = 1, onChange, show }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  show: (v: number) => string;
}) {
  return (
    <label className="ac-ped__slider">
      <span className="rx-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="rx-num ac-ped__val">{show(value)}</span>
    </label>
  );
}

export function AvatarEditor({
  file,
  saving,
  onCancel,
  onUse,
}: {
  file: File;
  saving: boolean;
  onCancel: () => void;
  onUse: (image: Blob) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [look, setLook] = useState<Look>(START);
  const [error, setError] = useState<string | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; look: Look } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => setImg(el);
    el.onerror = () => setFailed(true);
    el.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (img && canvasRef.current) draw(canvasRef.current, img, look);
  }, [img, look]);

  const change = (next: Partial<Look>) => img && setLook((l) => clampLook(img, { ...l, ...next }));

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, look };
  };
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !img) return;
    const size = e.currentTarget.getBoundingClientRect().width || 1;
    setLook(clampLook(img, { ...d.look, x: d.look.x + (e.clientX - d.x) / size, y: d.look.y + (e.clientY - d.y) / size }));
  };
  const onUp = () => {
    drag.current = null;
  };

  if (failed) {
    return (
      <div className="ac-ped">
        <p className="rx-help rx-help--error m-0">That file couldn&apos;t be opened. Use a JPEG, PNG or WebP picture.</p>
        <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={onCancel}>
          Back
        </button>
      </div>
    );
  }

  const pct = (v: number) => `${v}%`;
  return (
    <div className="ac-ped">
      <div className="ac-ped__frame">
        <canvas
          ref={canvasRef}
          width={OUT}
          height={OUT}
          className="ac-ped__canvas"
          aria-label="Your picture: drag to move it"
          role="img"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        />
        {!img ? <span className="rx-spin ac-ped__wait" aria-hidden="true" /> : null}
      </div>
      <p className="rx-small m-0 text-center">Drag the picture to place it in the circle.</p>

      <div className="ac-ped__tools">
        <Slider label="Zoom" value={look.zoom} min={1} max={4} step={0.01} onChange={(zoom) => change({ zoom })} show={(v) => `${v.toFixed(1)}×`} />
        <Slider label="Brightness" value={look.brightness} min={50} max={150} onChange={(brightness) => change({ brightness })} show={pct} />
        <Slider label="Contrast" value={look.contrast} min={50} max={150} onChange={(contrast) => change({ contrast })} show={pct} />
        <Slider label="Saturation" value={look.saturation} min={0} max={200} onChange={(saturation) => change({ saturation })} show={pct} />
        <div className="ac-ped__row">
          <button type="button" className="rx-btn rx-btn--ghost rx-btn--s" onClick={() => change({ turn: (look.turn + 90) % 360 })} disabled={!img}>
            <RotateCw className="size-3.5" aria-hidden="true" />
            Rotate
          </button>
          <button type="button" className="rx-btn rx-btn--ghost rx-btn--s" onClick={() => setLook(START)} disabled={!img}>
            Reset
          </button>
        </div>
      </div>

      {error ? <p className="rx-help rx-help--error m-0">{error}</p> : null}
      <div className="ac-ped__row ac-ped__actions">
        <button type="button" className="rx-btn rx-btn--secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="rx-btn rx-btn--primary"
          disabled={!img || saving}
          aria-busy={saving || undefined}
          onClick={async () => {
            if (!img) return;
            setError(null);
            try {
              onUse(await exportPicture(img, look));
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          {saving ? <span className="rx-spin" aria-hidden="true" /> : null}
          Use picture
        </button>
      </div>
    </div>
  );
}
