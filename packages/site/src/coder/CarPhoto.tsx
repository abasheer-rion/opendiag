import { useEffect, useRef, useState } from "react";
import { Button, toast } from "@opendiag/ui";
import { useRecords } from "./useRecords.ts";
import { fitSize } from "./vault.ts";

interface Photo {
  id: string;
  blob: Blob;
}
const readPhoto = (x: unknown): Photo | undefined => {
  const p = x as Photo | null;
  return p && p.id === "car" && p.blob instanceof Blob ? p : undefined;
};

const MAX_INPUT = 30 * 1024 * 1024;

/** Re-encoded and shrunk, which also drops the location and camera data in the original. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const [w, h] = fitSize(bitmap.width, bitmap.height, 1600);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  g.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise((done, reject) => canvas.toBlob((b) => (b ? done(b) : reject(new Error("no picture"))), "image/webp", 0.86));
}

/** A plain four-door sedan, drawn for this page. No maker's badge or grille. */
function Sedan() {
  return (
    <svg className="coder-sedan" viewBox="0 0 640 220" role="img" aria-label="Drawing of a sedan">
      <ellipse className="shadow" cx="322" cy="204" rx="290" ry="9" />
      <path className="body" d="M36 160c-7-2-10-9-9-20l3-22c2-9 8-13 20-16l104-16c30-22 66-44 100-52 22-5 82-6 112-1 34 8 70 32 98 53l104 12c26 4 41 13 44 29l3 24c1 6-3 9-11 9h-41a52 52 0 0 0-104 0H184a52 52 0 0 0-104 0z" />
      <path className="glass" d="M180 85c27-19 55-35 84-41 12-3 28-4 42-4l4 45zM322 40c24 0 46 2 58 5 26 8 52 25 75 42l-129-1z" />
      <path className="line" d="M316 40l5 124M172 90c96-4 210-1 316 8M184 162h272M235 104h24M367 105h24" />
      <path className="lamp" d="M31 118l34-5-6 14H30zM608 118l-32-2 5 13h29z" />
      {[132, 508].map((x) => (
        <g key={x}>
          <circle className="tyre" cx={x} cy="162" r="40" />
          <circle className="rim" cx={x} cy="162" r="25" />
          <path className="spoke" d={`M${x} 137v50M${x - 24} 154l48 16M${x - 15} 182l30-40M${x + 15} 182l-30-40M${x + 24} 154l-48 16`} />
          <circle className="hub" cx={x} cy="162" r="7" />
        </g>
      ))}
    </svg>
  );
}

export function CarPhoto() {
  const photo = useRecords("photo", readPhoto);
  const [url, setUrl] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const stored = photo.items[0];

  useEffect(() => {
    if (!stored) return setUrl(undefined);
    const made = URL.createObjectURL(stored.blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [stored]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_INPUT) return toast("That picture is over 30 MB.");
    let blob: Blob;
    try {
      blob = await shrink(file);
    } catch {
      return toast("This browser cannot read that picture. Try a JPEG or PNG.", { ms: 8000 });
    }
    await photo.put({ id: "car", blob });
  };

  return (
    <div className="coder-photo">
      {url ? <img src={url} alt="Your car" onError={() => { setUrl(undefined); toast("The saved photo is damaged."); }} /> : <Sedan />}
      <div className="coder-photo-foot">
        <span className="ui-label">{url ? (photo.persisted ? "Your photo, kept in this browser only." : "This browser is not saving the photo.") : "A drawing until you add your own photo."}</span>
        <Button size="sm" icon="image" disabled={!photo.ready} onClick={() => input.current?.click()}>{stored ? "Change photo" : "Add my photo"}</Button>
        {stored && <Button size="sm" variant="tertiary" icon="trash" onClick={() => void photo.remove(stored, "Photo")}>Remove</Button>}
        <input ref={input} type="file" accept="image/*" hidden aria-label="Add my photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void pick(f); }} />
      </div>
    </div>
  );
}
