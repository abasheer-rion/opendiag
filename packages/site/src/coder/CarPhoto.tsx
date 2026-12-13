import { useEffect, useRef, useState } from "react";
import { Button, toast } from "@opendiag/ui";
import { useRecords } from "./useRecords.ts";
import { fitSize } from "./vault.ts";
import { CarCredit, CarImage } from "../components/CarImage.tsx";
import { DEFAULT_CODE } from "../lib/carphoto.ts";

interface Photo {
  id: string;
  blob: Blob;
}
const readPhoto = (x: unknown): Photo | undefined => {
  const p = x as Photo | null;
  return p && typeof p.id === "string" && /^car(-|$)/.test(p.id) && p.blob instanceof Blob ? p : undefined;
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

export function CarPhoto({ code, models }: { code: string; models: readonly string[] }) {
  const photo = useRecords("photo", readPhoto);
  const [url, setUrl] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  // Each car keeps its own photo. The first one saved was the F30, under the plain id.
  const id = code === DEFAULT_CODE ? "car" : `car-${code}`;
  const stored = photo.items.find((p) => p.id === id);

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
    await photo.put({ id, blob });
  };

  return (
    <div className="coder-photo">
      <CarImage code={code} models={models} own={url} faceRight onOwnError={() => { setUrl(undefined); toast("The saved photo is damaged."); }} />
      {url ? <span className="ui-label">{photo.persisted ? "Your photo, kept in this browser only." : "This browser is not saving the photo."}</span> : <CarCredit code={code} faceRight />}
      <div className="coder-photo-foot">
        <Button size="sm" icon="image" disabled={!photo.ready} onClick={() => input.current?.click()}>{stored ? "Change photo" : "Add my photo"}</Button>
        {stored && <Button size="sm" variant="tertiary" icon="trash" onClick={() => void photo.remove(stored, "Photo")}>Remove</Button>}
        <input ref={input} type="file" accept="image/*" hidden aria-label="Add my photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void pick(f); }} />
      </div>
    </div>
  );
}
