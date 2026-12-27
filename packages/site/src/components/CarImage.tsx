import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@opendiag/ui";
import manifest from "../data/car-photos.json";
import { CarFloor } from "./CarFloor.tsx";
import { pictureFor, shapeFor, type CarPicture, type Shape } from "../lib/carphoto.ts";

export const PICTURES = manifest as Readonly<Record<string, CarPicture>>;

// Our own plain outlines. No badge and no maker's grille.
const BODY: Record<Shape, { body: string; glass: string }> = {
  sedan: {
    body: "M36 160c-7-2-10-9-9-20l3-22c2-9 8-13 20-16l104-16c30-22 66-44 100-52 22-5 82-6 112-1 34 8 70 32 98 53l104 12c26 4 41 13 44 29l3 24c1 6-3 9-11 9h-41a52 52 0 0 0-104 0H184a52 52 0 0 0-104 0z",
    glass: "M180 85c27-19 55-35 84-41 12-3 28-4 42-4l4 45zM322 40c24 0 46 2 58 5 26 8 52 25 75 42l-129-1z",
  },
  suv: {
    body: "M36 160c-7-2-10-9-9-20l3-44c2-10 9-14 21-16l103-13 62-50c9-7 18-9 30-10 82-7 190-7 276 0 16 1 26 7 33 19l40 66c10 6 15 14 15 27l-2 32c0 6-4 9-12 9h-27a52 52 0 0 0-104 0H184a52 52 0 0 0-104 0z",
    glass: "M184 70l45-37c7-6 14-8 24-8l60-2v47zM329 23c60-1 130 0 180 3l8 44H329zM523 27c13 1 21 6 27 16l18 29-37-1z",
  },
  coupe: {
    body: "M36 160c-7-2-10-9-9-20l3-20c2-9 8-13 20-16l128-18c34-22 70-38 108-43 30-4 76-2 108 8 36 12 70 30 100 41l72 8c28 5 45 15 48 31l2 20c1 6-3 9-11 9h-41a52 52 0 0 0-104 0H184a52 52 0 0 0-104 0z",
    glass: "M212 85c26-16 52-27 82-31 26-3 52-2 74 3 30 9 58 22 82 33z",
  },
};

function Shadow({ shape }: { shape: Shape }) {
  return (
    <svg className="car-shadow" viewBox="0 0 640 220" role="img" aria-label="Grey outline of a car, no photo">
      <path className="body" d={BODY[shape].body} />
      <path className="glass" d={BODY[shape].glass} />
      {[132, 508].map((x) => (
        <g key={x}>
          <circle className="tyre" cx={x} cy="162" r="40" />
          <circle className="rim" cx={x} cy="162" r="23" />
        </g>
      ))}
    </svg>
  );
}

/** Studio light that plays over the car on its own. Clipped to the cut-out photo, so it lands on the bodywork only. */
function Light({ src }: { src: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    ref.current?.style.setProperty("--car", `url("${src}")`);
  }, [src]);
  // Stands still while it is scrolled out of view.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => el.toggleAttribute("data-off", !entries[entries.length - 1]!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <span ref={ref} className="car-light" aria-hidden />;
}

/** A photo of a car pointing left is turned round where the page wants it pointing right. */
const mirrored = (code: string): boolean => pictureFor(PICTURES, code)?.faces === "left";

/** The car floating on a dark stage, or small in a table. `own` is the reader's own photo and wins. */
export function CarImage({ code, models, own, onOwnError, thumb = false, faceRight = false, floor = false }: { code: string; models: readonly string[]; own?: string; onOwnError?: () => void; thumb?: boolean; faceRight?: boolean; floor?: boolean }) {
  const [failed, setFailed] = useState<string>();
  const picture = pictureFor(PICTURES, code);
  const src = own ?? (picture && failed !== code ? `/${picture.file}` : undefined);
  const alt = own ? "Your car" : `BMW ${code}`;
  const img = src && (
    <img
      src={src}
      alt={alt}
      width={own ? undefined : picture?.width}
      height={own ? undefined : picture?.height}
      loading={thumb ? "lazy" : undefined}
      decoding={thumb ? "async" : "sync"}
      onError={() => (own ? onOwnError?.() : setFailed(code))}
    />
  );
  if (thumb) return <span className="car-thumb">{img || <Shadow shape={shapeFor(models)} />}</span>;
  const mirror = faceRight && mirrored(code) && !own;
  // Only under a cut-out or the outline: the reader's own photo brings its own ground.
  const stand = floor && !own;
  return (
    <div className={["car-stage", own && "own", mirror && "mirror", stand && "grounded"].filter(Boolean).join(" ")}>
      <div className="car-float">
        {stand && <CarFloor src={src || undefined} mirror={mirror} />}
        {img || <Shadow shape={shapeFor(models)} />}
        {src && !own && <Light src={src} />}
      </div>
    </div>
  );
}

/** Who took the photo on the stage. CC licences ask for this next to the picture or one link away. */
export function CarCredit({ code, faceRight = false }: { code: string; faceRight?: boolean }) {
  const p = pictureFor(PICTURES, code);
  if (!p) return <span className="car-credit">No photo of this car yet.</span>;
  return (
    <details className="car-credit">
      <summary aria-label="Photo credit" title="Photo credit"><Icon name="info" size={14} /></summary>
      <span>Photo: <a href={p.source} rel="noreferrer">{p.author}</a>, {p.licenseUrl ? <a href={p.licenseUrl} rel="noreferrer">{p.license}</a> : p.license}, background removed{faceRight && mirrored(code) ? ", mirrored" : ""}. <a href="/credits/">All credits</a></span>
    </details>
  );
}
