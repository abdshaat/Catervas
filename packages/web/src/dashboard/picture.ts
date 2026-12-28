/**
 * Pictures that a person attaches on a phone. A photo of a phone has far more detail than an agent reads, and a phone
 * line is slow, so a large one is made smaller here. That also leaves out where the photo was taken.
 */

/** The longest side of a picture that is sent, in pixels. */
const LONGEST = 2_000;
/** From this size on, a picture is made smaller. */
const LARGE = 800 * 1024;
/** The side of the small picture that shows in the message box. */
const SMALL = 144;

const ENDING = /\.([a-z0-9]+)$/i;
/** The kinds that an agent reads. A photo of an iPhone is often of another kind. */
const READ = /\.(png|jpe?g|webp|gif)$/i;
const OTHERS = /\.(heic|heif|avif|bmp|tiff?)$/i;

export const isPicture = (file: { name: string; type: string }): boolean => READ.test(file.name) || OTHERS.test(file.name) || (file.type.startsWith("image/") && file.type !== "image/svg+xml");

export interface Prepared {
  file: File;
  /** The small picture for the message box, as a `data:` address, because the page may show no other. */
  small: string | null;
}

async function drawn(bitmap: ImageBitmap, width: number, height: number, from: [number, number, number, number]): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d")!;
  // A picture without a background gets a white one, because the kind that is sent has none.
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, width, height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(bitmap, ...from, 0, 0, width, height);
  return canvas;
}

/** The picture as it is sent. Null when this browser cannot open it and an agent cannot read it either. */
export async function preparePicture(file: File): Promise<Prepared | null> {
  const known = READ.test(file.name);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return known ? { file, small: null } : null;
  }
  try {
    const { width, height } = bitmap;
    const side = Math.min(width, height);
    const small = (await drawn(bitmap, SMALL, SMALL, [(width - side) / 2, (height - side) / 2, side, side])).toDataURL("image/jpeg", 0.8);
    // A moving picture stays as it is, and so does a small one.
    if (known && (/\.gif$/i.test(file.name) || file.size <= LARGE)) return { file, small };
    const scale = Math.min(1, LONGEST / Math.max(width, height));
    const canvas = await drawn(bitmap, Math.round(width * scale), Math.round(height * scale), [0, 0, width, height]);
    const made = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!made || (known && made.size >= file.size)) return known ? { file, small } : null;
    return { file: new File([made], `${file.name.replace(ENDING, "") || "Photo"}.jpg`, { type: "image/jpeg" }), small };
  } finally {
    bitmap.close();
  }
}
