// A low stand and contact shadows under a cut-out car, drawn in the photo's own pixel space so they stay under the tyres.
import { useEffect, useId, useState } from "react";
import { bottomProfile, ground, type Ground, type Point } from "../lib/ground.ts";

interface Box { width: number; height: number; ground: Ground }

/** Read at this width: plenty for finding tyres, and quick. */
const SAMPLE_W = 250;

function measure(img: HTMLImageElement, mirror: boolean): Box | undefined {
  const width = SAMPLE_W;
  const height = Math.round((img.naturalHeight / img.naturalWidth) * width);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || !height) return undefined;
  if (mirror) ctx.setTransform(-1, 0, 0, 1, width, 0);
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
  const found = ground(bottomProfile(alpha, width, height), width, height);
  return found && { width, height, ground: found };
}

/** The drawn outline's two wheels, in its own 640 by 220 box. */
function outline(): Box {
  const wheels: Point[] = [[132, 202], [508, 202]];
  return { width: 640, height: 220, ground: ground(wheels, 640, 220)! };
}

export function CarFloor({ src, mirror = false }: { src: string | undefined; mirror?: boolean }) {
  const [box, setBox] = useState<Box>();
  const id = useId();
  useEffect(() => {
    if (!src) return void setBox(outline());
    let gone = false;
    const img = new Image();
    img.onload = () => { if (!gone) setBox(measure(img, mirror)); };
    img.src = src;
    return () => { gone = true; };
  }, [src, mirror]);
  if (!box) return null;
  const { width, height } = box;
  const { floor: f, contacts, shadow } = box.ground;
  const lip = height * 0.045;
  return (
    <svg className="car-floor" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
      <defs>
        <linearGradient id={`${id}top`} x1="0" y1="0" x2="0" y2="1">
          <stop className="car-floor-light" offset="0" stopOpacity="0.03" />
          <stop className="car-floor-light" offset="1" stopOpacity="0.13" />
        </linearGradient>
        <linearGradient id={`${id}edge`} x1="0" y1="0" x2="1" y2="0">
          <stop className="car-floor-light" offset="0" stopOpacity="0" />
          <stop className="car-floor-light" offset="0.5" stopOpacity="0.3" />
          <stop className="car-floor-light" offset="1" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}soft`} x="-30%" y="-100%" width="160%" height="300%"><feGaussianBlur stdDeviation={width * 0.018} /></filter>
        <filter id={`${id}tight`} x="-60%" y="-150%" width="220%" height="400%"><feGaussianBlur stdDeviation={width * 0.006} /></filter>
      </defs>
      <ellipse className="car-floor-side" cx={f.cx} cy={f.cy + lip} rx={f.rx} ry={f.ry} />
      <ellipse className="car-floor-base" cx={f.cx} cy={f.cy} rx={f.rx} ry={f.ry} />
      <ellipse cx={f.cx} cy={f.cy} rx={f.rx} ry={f.ry} fill={`url(#${id}top)`} />
      <path fill="none" stroke={`url(#${id}edge)`} strokeWidth="0.6" d={`M${f.cx - f.rx} ${f.cy}A${f.rx} ${f.ry} 0 0 0 ${f.cx + f.rx} ${f.cy}`} />
      <polygon className="car-floor-shade" points={shadow.map((p) => p.join(",")).join(" ")} filter={`url(#${id}soft)`} />
      {contacts.map(([x, y]) => <ellipse key={x} className="car-floor-contact" cx={x} cy={y - height * 0.008} rx={width * 0.06} ry={height * 0.022} filter={`url(#${id}tight)`} />)}
    </svg>
  );
}
