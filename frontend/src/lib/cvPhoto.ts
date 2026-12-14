/**
 * CV photo helpers for the CV Builder.
 *
 * The browser shrinks the chosen picture to a small square JPEG
 * (PHOTO_SIZE px) before it is saved, so the saved document stays small.
 * The photo is stored inside the user's own CV document (only the owner
 * can load it) and is removed with the "Remove photo" button.
 */
import type { CvPhotoShape } from "./cvPdf";

export const PHOTO_TYPES = ["image/jpeg", "image/png"] as const;
/** Largest original file we accept (it is shrunk before saving). */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** Saved photo is PHOTO_SIZE × PHOTO_SIZE pixels. */
export const PHOTO_SIZE = 360;

export const PHOTO_SHAPES: { id: CvPhotoShape; label: string }[] = [
  { id: "square", label: "Square" },
  { id: "rounded", label: "Rounded" },
  { id: "circle", label: "Circle" },
];

/** Check the picked file. Returns an easy error message, or null if OK. */
export function checkPhotoFile(file: { type: string; size: number }): string | null {
  if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return "Please choose a JPG or PNG photo.";
  }
  if (file.size > PHOTO_MAX_BYTES) return "This photo is too big (max 5 MB).";
  if (file.size === 0) return "This file is empty.";
  return null;
}

/** Centre square crop of a w × h picture: { sx, sy, side }. */
export function centreSquare(w: number, h: number): { sx: number; sy: number; side: number } {
  const side = Math.min(w, h);
  return { sx: Math.round((w - side) / 2), sy: Math.round((h - side) / 2), side };
}

/** Browser only: picture file → small square JPEG data URL. */
export async function shrinkPhoto(file: File): Promise<string> {
  // Read as a data: URL, not a blob: URL — the app's security policy
  // (img-src 'self' data:) blocks blob: pictures.
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("This photo could not be read."));
    reader.readAsDataURL(file);
  });
  {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("This photo could not be opened."));
      el.src = url;
    });
    const { sx, sy, side } = centreSquare(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot resize photos.");
    ctx.fillStyle = "#ffffff"; // PNG transparency → white, like paper
    ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    return canvas.toDataURL("image/jpeg", 0.85);
  }
}
