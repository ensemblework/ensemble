import { type CanvasFile, sha256Hex } from "./canvas-types";

/** The longest side of a picture made from an SVG. */
const SVG_RASTER_MAX = 2048;
const STORABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function dataUrlBytes(dataURL: string): Uint8Array {
  const comma = dataURL.indexOf(",");
  const head = dataURL.slice(0, comma);
  const body = dataURL.slice(comma + 1);
  if (head.endsWith(";base64")) {
    const binary = atob(body);
    const out = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the picture."));
    reader.readAsDataURL(blob);
  });
}

/** An SVG drawn into a PNG, so no SVG is ever stored or shown to others (scripts and outside links inside it never run). */
export async function rasterizeSvg(dataURL: string): Promise<{ bytes: Uint8Array; dataURL: string }> {
  const image = new Image();
  image.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("That SVG could not be drawn."));
    image.src = dataURL;
  });
  const width = image.naturalWidth || 512;
  const height = image.naturalHeight || 512;
  const scale = Math.min(1, SVG_RASTER_MAX / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw the SVG.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("This browser cannot draw the SVG.");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), dataURL: await blobToDataUrl(blob) };
}

/**
 * A picture ready to store: PNG, JPEG, GIF or WebP, under the SHA-256 of its bytes. An SVG becomes a PNG, and a
 * picture whose id is not its hash (pasted from elsewhere) gets its hash as id; `from` is then the id it had.
 */
export async function preparePicture(file: CanvasFile): Promise<{ fileId: string; bytes: Uint8Array; file: CanvasFile; from: string | null }> {
  let bytes = dataUrlBytes(file.dataURL);
  let dataURL = file.dataURL;
  let mimeType = file.mimeType;
  if (mimeType === "image/svg+xml") {
    ({ bytes, dataURL } = await rasterizeSvg(file.dataURL));
    mimeType = "image/png";
  }
  if (!STORABLE.has(mimeType)) throw new Error("Whiteboards take PNG, JPEG, GIF, WebP and SVG pictures.");
  const fileId = await sha256Hex(bytes);
  return { fileId, bytes, file: { id: fileId, mimeType, dataURL, created: file.created }, from: fileId === file.id ? null : file.id };
}

/** Image elements' picture ids that the canvas does not hold yet. */
export function missingPictures(elements: readonly { type: string; isDeleted?: boolean; fileId?: string | null }[], have: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  for (const element of elements) if (element.type === "image" && !element.isDeleted && element.fileId && !(element.fileId in have)) ids.add(element.fileId);
  return [...ids];
}

/** The MIME type Excalidraw writes into the PNGs and SVGs it exports, with the whole scene after it. */
const SCENE_MIME = "application/vnd.excalidraw+json";

/** Whether a PNG's or an SVG's bytes carry an Excalidraw scene (a PNG tEXt keyword, an SVG comment: ASCII in both). */
export function holdsScene(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes).includes(SCENE_MIME);
}

/**
 * A dropped file as the canvas may take it: a picture, as a plain picture. Excalidraw loads a picture that carries
 * a scene in place of the whole scene, out of DrawingSync's sight, so such a PNG is drawn again without it and such
 * an SVG loses its scene marker (Excalidraw then inserts it, and the Hub rasterises it like any SVG). Anything that
 * is not a picture (an `.excalidraw` file) gives null.
 */
export async function plainPicture(file: File): Promise<File | null> {
  if (!file.type.startsWith("image/")) return null;
  if (file.type !== "image/png" && file.type !== "image/svg+xml") return file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!holdsScene(bytes)) return file;
  if (file.type === "image/svg+xml") return new File([new TextDecoder().decode(bytes).replaceAll(SCENE_MIME, "image/svg+xml")], file.name, { type: file.type });
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? new File([blob], file.name, { type: "image/png" }) : null;
}
